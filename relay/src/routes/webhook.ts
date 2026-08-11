import { Router } from "express";
import type { Request, Response } from "express";
import { tradeEventSchema } from "../types.js";
import type { BusinessEvent, RelayResponse, TradeEventPayload } from "../types.js";
import type { DedupService } from "../services/dedup.js";
import type { AuditService } from "../services/audit.js";
import type { TelegramService } from "../services/telegram.js";
import type { DiscordService } from "../services/discord.js";
import { formatTelegramMessage } from "../formatters/telegram-formatter.js";
import {
  inferStrategyClass,
  resolveSticker,
} from "../formatters/sticker-resolver.js";
import { resolveStrategy } from "../domain/strategy-registry.js";

interface WebhookDeps {
  readonly dedup: DedupService;
  readonly audit: AuditService;
  readonly telegram: TelegramService;
  readonly discord?: DiscordService;
  readonly signalFilter?: {
    readonly account: string;
  };
}

const CLOSE_FAMILY: ReadonlySet<BusinessEvent> = new Set([
  "POSITION_PARTIALLY_CLOSED",
  "POSITION_CLOSED",
  "STOP_LOSS_TRIGGERED",
  "TAKE_PROFIT_TRIGGERED",
]);

const VANTAGE_SIGNAL_EVENTS: ReadonlySet<BusinessEvent> = new Set([
  "POSITION_OPENED",
  "POSITION_PARTIALLY_CLOSED",
  "POSITION_CLOSED",
  "STOP_LOSS_TRIGGERED",
  "TAKE_PROFIT_TRIGGERED",
]);

// Brokers may split a single close order into multiple fills that arrive
// within milliseconds. Collapse fragments seen on the same position inside
// this window into one Telegram message via editMessageText.
const FRAGMENT_AGGREGATION_WINDOW_SECONDS = 3;

function isCloseFamily(event: BusinessEvent): boolean {
  return CLOSE_FAMILY.has(event);
}

/** Combine a newly arrived close fragment with the already-sent sibling. */
function aggregateCloseFragments(
  sibling: TradeEventPayload,
  incoming: TradeEventPayload,
): TradeEventPayload {
  const combinedVolume = sibling.volume + incoming.volume;

  const weightedPrice =
    combinedVolume > 0
      ? (sibling.price * sibling.volume + incoming.price * incoming.volume) /
        combinedVolume
      : incoming.price;

  // Promote to the more terminal event: CLOSED > *_TRIGGERED > PARTIALLY_CLOSED.
  const rank: Record<BusinessEvent, number> = {
    POSITION_PARTIALLY_CLOSED: 1,
    STOP_LOSS_TRIGGERED: 2,
    TAKE_PROFIT_TRIGGERED: 2,
    POSITION_CLOSED: 3,
  } as unknown as Record<BusinessEvent, number>;
  const finalEventType =
    (rank[incoming.event_type] ?? 0) >= (rank[sibling.event_type] ?? 0)
      ? incoming.event_type
      : sibling.event_type;

  // If the final event is terminal (no position left), express the combined
  // close as the full volume so the formatter renders 100% / no "partial".
  const isTerminal =
    finalEventType === "POSITION_CLOSED" ||
    finalEventType === "STOP_LOSS_TRIGGERED" ||
    finalEventType === "TAKE_PROFIT_TRIGGERED";

  const total_volume = isTerminal ? combinedVolume : incoming.total_volume;

  return {
    ...incoming,
    event_type: finalEventType,
    volume: combinedVolume,
    price: weightedPrice,
    open_price: sibling.open_price || incoming.open_price,
    total_volume,
    mfe_low: mergeMinimumPositive(sibling.mfe_low, incoming.mfe_low),
    mfe_high: Math.max(sibling.mfe_high ?? 0, incoming.mfe_high ?? 0),
  };
}

function mergeMinimumPositive(a?: number, b?: number): number {
  const values = [a ?? 0, b ?? 0].filter((value) => value > 0);
  return values.length > 0 ? Math.min(...values) : 0;
}

export function createWebhookRouter(deps: WebhookDeps): Router {
  const router = Router();

  router.post("/mt5/events", async (req: Request, res: Response) => {
    // Step 1: Validate schema
    const parsed = tradeEventSchema.safeParse(req.body);
    if (!parsed.success) {
      const errorDetail = parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");

      deps.audit.log(
        req.body?.idempotency_key ?? "unknown",
        "schema_rejected",
        errorDetail,
      );

      const response: RelayResponse = {
        ok: false,
        duplicate: false,
        accepted: false,
        error: `Schema validation failed: ${errorDetail}`,
      };
      res.status(400).json(response);
      return;
    }

    const payload = parsed.data;
    const signalStrategy = resolveStrategy(payload.magic);

    // Defence in depth: the MT5 EA applies the same restrictions, and the
    // relay also rejects events from another account or strategy magic.
    if (
      deps.signalFilter &&
      (payload.account !== deps.signalFilter.account ||
        !signalStrategy ||
        !VANTAGE_SIGNAL_EVENTS.has(payload.event_type))
    ) {
      deps.audit.log(
        payload.idempotency_key,
        "signal_filtered",
        `account=${payload.account} magic=${payload.magic} event=${payload.event_type}`,
      );
      const response: RelayResponse = {
        ok: true,
        duplicate: false,
        accepted: false,
      };
      res.status(200).json(response);
      return;
    }

    // Step 2: Dedup check
    const dedupResult = deps.dedup.check(payload.idempotency_key);
    if (dedupResult.status === "pending") {
      deps.audit.log(payload.idempotency_key, "duplicate_pending");
      const response: RelayResponse = {
        ok: false,
        duplicate: false,
        accepted: false,
        error: "Signal delivery is still pending; retry later",
      };
      res.status(503).json(response);
      return;
    }
    if (dedupResult.status === "delivered") {
      deps.audit.log(payload.idempotency_key, "duplicate_suppressed");

      const response: RelayResponse = {
        ok: true,
        duplicate: true,
        accepted: true,
        message_id: dedupResult.existingMessageId,
      };
      res.status(200).json(response);
      return;
    }

    // Step 3: Record in dedup table (before sending to prevent race)
    try {
      deps.dedup.record(payload);
    } catch (err) {
      // Resolve the winner's state instead of reporting an undelivered row
      // as successful.
      const concurrent = deps.dedup.check(payload.idempotency_key);
      const delivered = concurrent.status === "delivered";
      deps.audit.log(
        payload.idempotency_key,
        delivered ? "concurrent_duplicate" : "duplicate_pending",
      );
      const response: RelayResponse = delivered
        ? {
            ok: true,
            duplicate: true,
            accepted: true,
            message_id: concurrent.existingMessageId,
          }
        : {
            ok: false,
            duplicate: false,
            accepted: false,
            error: "Signal delivery is still pending; retry later",
          };
      res.status(delivered ? 200 : 503).json(response);
      return;
    }

    // Step 4: Broker fragmentation — if a prior close-family event was just
    // sent for this position, edit that message with combined volume/price
    // instead of sending a new one.
    let siblingKey: string | null = null;
    let effectivePayload = payload;
    if (isCloseFamily(payload.event_type) && payload.position_id) {
      const sibling = deps.dedup.findRecentCloseSibling(
        payload.position_id,
        FRAGMENT_AGGREGATION_WINDOW_SECONDS,
        payload.price,
      );
      if (sibling) {
        effectivePayload = aggregateCloseFragments(sibling.payload, payload);
        siblingKey = sibling.idempotencyKey;
      }
    }

    // Step 5: For close events, calculate overall P&L including previous partial closes
    let overallProfitable: boolean | null = null;
    let partialTakeProfitLevel: 1 | 2 | undefined;
    if (
      (effectivePayload.event_type === "POSITION_CLOSED" ||
        effectivePayload.event_type === "POSITION_PARTIALLY_CLOSED") &&
      effectivePayload.position_id &&
      effectivePayload.direction
    ) {
      const prevCloses = deps.dedup.getPositionCloses(
        effectivePayload.position_id,
      );
      const dirMul = effectivePayload.direction === "BUY" ? 1 : -1;
      let totalPnL = 0;
      // Sum P&L from previous closes (excluding the sibling we're merging
      // into — its volume is already counted inside effectivePayload).
      for (const prev of prevCloses) {
        if (prev.idempotency_key === payload.idempotency_key) continue;
        if (siblingKey && prev.idempotency_key === siblingKey) continue;
        const entry = prev.open_price ?? prev.price;
        if (entry > 0 && prev.price > 0) {
          totalPnL += (prev.price - entry) * prev.volume * dirMul;
        }
      }
      // Add current close P&L (aggregated)
      const currentEntry = effectivePayload.open_price ?? 0;
      if (currentEntry > 0 && effectivePayload.price > 0) {
        totalPnL +=
          (effectivePayload.price - currentEntry) *
          effectivePayload.volume *
          dirMul;
      }
      if (totalPnL !== 0) {
        overallProfitable = totalPnL > 0;
      }
    }

    if (
      effectivePayload.event_type === "POSITION_PARTIALLY_CLOSED" &&
      effectivePayload.position_id &&
      overallProfitable === true
    ) {
      partialTakeProfitLevel = deps.dedup.getNextPartialTakeProfitLevel(
        effectivePayload.position_id,
        siblingKey,
      );
    }

    const entryPayload = effectivePayload.position_id
      ? deps.dedup.getPositionEntry(effectivePayload.position_id)
      : null;
    const strategyClass = inferStrategyClass(
      effectivePayload,
      entryPayload?.comment,
    );

    // For fresh signals, publish the native sticker before the text.
    const message = formatTelegramMessage(
      effectivePayload,
      overallProfitable,
      partialTakeProfitLevel,
      strategyClass,
      entryPayload?.volume,
      signalStrategy,
    );
    const stickerResult = resolveSticker(
      effectivePayload,
      partialTakeProfitLevel,
      strategyClass,
    );
    let messageId: string | undefined;
    // Fragment aggregation edits an existing text message whose original
    // sticker (if any) is already attached. Don't send another sticker for
    // follow-up fragments.

    const sendFreshSignal = async (): Promise<string> => {
      let stickerMessageId: string | undefined;
      try {
        if (stickerResult) {
          stickerMessageId = await deps.telegram.sendSticker(stickerResult.fileId);
          deps.audit.log(
            payload.idempotency_key,
            "sticker_sent",
            `sticker=${stickerResult.name} message_id=${stickerMessageId}`,
          );
        }

        const textMessageId = await deps.telegram.sendMessage(message);
        deps.dedup.markDelivered(payload.idempotency_key, textMessageId);
        deps.audit.log(
          payload.idempotency_key,
          "telegram_sent",
          `message_id=${textMessageId}`,
        );
        return textMessageId;
      } catch (err) {
        if (stickerMessageId) {
          try {
            await deps.telegram.deleteMessage(stickerMessageId);
          } catch {
            // Best-effort rollback; preserve the original delivery error.
          }
        }
        throw err;
      }
    };

    try {
      if (siblingKey && payload.position_id) {
        const sibling = deps.dedup.findRecentCloseSibling(
          payload.position_id,
          FRAGMENT_AGGREGATION_WINDOW_SECONDS,
          payload.price,
        );
        if (sibling) {
          await deps.telegram.editMessage(sibling.messageId, message);
          messageId = sibling.messageId;
          if (deps.discord) {
            const discordMessageId = deps.dedup.getDiscordMessageId(
              sibling.idempotencyKey,
            );
            if (discordMessageId) {
              try {
                await deps.discord.editMessage(discordMessageId, message);
                deps.dedup.updateDiscordMessageId(
                  payload.idempotency_key,
                  discordMessageId,
                );
                deps.audit.log(
                  payload.idempotency_key,
                  "discord_edited",
                  `sibling=${sibling.idempotencyKey} message_id=${discordMessageId}`,
                );
              } catch (err) {
                deps.audit.log(
                  payload.idempotency_key,
                  "discord_edit_failed",
                  err instanceof Error ? err.message : String(err),
                );
              }
            }
          }
          // Persist aggregated payload on the sibling row so subsequent
          // fragments continue to compound against the combined state.
          deps.dedup.updateAggregatedPayload(sibling.idempotencyKey, {
            ...effectivePayload,
            idempotency_key: sibling.idempotencyKey,
          });
          deps.dedup.markDelivered(payload.idempotency_key, sibling.messageId);
          deps.audit.log(
            payload.idempotency_key,
            "telegram_edited",
            `sibling=${sibling.idempotencyKey} message_id=${sibling.messageId}`,
          );
        } else {
          // Sibling vanished between the two lookups — fall back to send.
          messageId = await sendFreshSignal();
        }
      } else {
        messageId = await sendFreshSignal();
      }
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      deps.dedup.remove(payload.idempotency_key);
      deps.audit.log(
        payload.idempotency_key,
        "telegram_failed",
        errorMsg,
      );

      // Telegram delivery failed, so remove the dedup record and allow retries.
      const response: RelayResponse = {
        ok: false,
        duplicate: false,
        accepted: false,
        error: "Telegram delivery failed",
      };
      res.status(502).json(response);
      return;
    }

    if (deps.discord && !siblingKey) {
      try {
        const discordId = await deps.discord.sendMessage(message);
        deps.dedup.updateDiscordMessageId(payload.idempotency_key, discordId);
        deps.audit.log(payload.idempotency_key, "discord_sent", `message_id=${discordId}`);
      } catch (err) {
        deps.audit.log(payload.idempotency_key, "discord_failed",
          err instanceof Error ? err.message : String(err));
      }
    }

    // Step 5: Success response
    const response: RelayResponse = {
      ok: true,
      duplicate: false,
      accepted: true,
      message_id: messageId,
    };
    res.status(200).json(response);
  });

  return router;
}
