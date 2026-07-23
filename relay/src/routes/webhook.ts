import { Router } from "express";
import type { Request, Response } from "express";
import { tradeEventSchema } from "../types.js";
import type { BusinessEvent, RelayResponse, TradeEventPayload } from "../types.js";
import type { DedupService } from "../services/dedup.js";
import type { AuditService } from "../services/audit.js";
import type { TelegramService } from "../services/telegram.js";
import type { DiscordService } from "../services/discord.js";
import { formatTelegramMessage } from "../formatters/telegram-formatter.js";
import { resolveSticker } from "../formatters/sticker-resolver.js";
import {
  classifyMarketOrderFromHistory,
  isBreakEvenFromSl,
  type MarketOrderClassification,
} from "../domain/market-order-classifier.js";
import {
  classifyPendingOrderUpdate,
  type PendingOrderUpdateClassification,
} from "../domain/pending-order-update-classifier.js";
import { calculatePips } from "../formatters/pips.js";

interface WebhookDeps {
  readonly dedup: DedupService;
  readonly audit: AuditService;
  readonly telegram: TelegramService;
  readonly discord?: DiscordService;
}

const CLOSE_FAMILY: ReadonlySet<BusinessEvent> = new Set([
  "POSITION_PARTIALLY_CLOSED",
  "POSITION_CLOSED",
  "STOP_LOSS_TRIGGERED",
  "TAKE_PROFIT_TRIGGERED",
]);

// Brokers may split a single close order into multiple fills that arrive
// within milliseconds. Collapse fragments seen on the same position inside
// this window into one Telegram message via editMessageText.
const FRAGMENT_AGGREGATION_WINDOW_SECONDS = 3;
const STOP_LOSS_CAMPAIGN_AGGREGATION_WINDOW_SECONDS = 5;
const OPEN_FRAGMENT_AGGREGATION_WINDOW_SECONDS = 2;
const TP1_BREAK_EVEN_EDIT_WINDOW_SECONDS = 120;

function isCloseFamily(event: BusinessEvent): boolean {
  return CLOSE_FAMILY.has(event);
}

function isPendingOrderExecution(payload: TradeEventPayload): boolean {
  if (
    payload.event_type !== "POSITION_OPENED" &&
    payload.event_type !== "POSITION_INCREASED"
  ) {
    return false;
  }
  const orderType = String(payload.raw?.["order_type"] ?? "");
  return (
    orderType.includes("_LIMIT") ||
    orderType === "ORDER_TYPE_BUY_STOP" ||
    orderType === "ORDER_TYPE_SELL_STOP"
  );
}

/** Combine a newly arrived close fragment with the already-sent sibling. */
function aggregateCloseFragments(
  sibling: TradeEventPayload,
  incoming: TradeEventPayload,
  preserveStopLossLayers = false,
): TradeEventPayload {
  const combinedVolume = sibling.volume + incoming.volume;

  const weightedPrice =
    combinedVolume > 0
      ? (sibling.price * sibling.volume + incoming.price * incoming.volume) /
        combinedVolume
      : incoming.price;
  const siblingOpenPrice = sibling.open_price || incoming.open_price;
  const incomingOpenPrice = incoming.open_price || sibling.open_price;
  const weightedOpenPrice =
    combinedVolume > 0
      ? (siblingOpenPrice * sibling.volume +
          incomingOpenPrice * incoming.volume) /
        combinedVolume
      : incomingOpenPrice;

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

  const raw = preserveStopLossLayers
    ? {
        ...incoming.raw,
        stop_loss_layers: [
          ...(Array.isArray(sibling.raw?.["stop_loss_layers"])
            ? sibling.raw["stop_loss_layers"]
            : [{
                entry: sibling.open_price,
                volume: sibling.volume,
                position_id: sibling.position_id,
              }]),
          ...(Array.isArray(incoming.raw?.["stop_loss_layers"])
            ? incoming.raw["stop_loss_layers"]
            : [{
                entry: incoming.open_price,
                volume: incoming.volume,
                position_id: incoming.position_id,
              }]),
        ],
      }
    : incoming.raw;

  return {
    ...incoming,
    event_type: finalEventType,
    volume: combinedVolume,
    price: weightedPrice,
    open_price: weightedOpenPrice,
    total_volume,
    mfe_low: mergeMinimumPositive(sibling.mfe_low, incoming.mfe_low),
    mfe_high: Math.max(sibling.mfe_high ?? 0, incoming.mfe_high ?? 0),
    raw,
  };
}

function mergeMinimumPositive(a?: number, b?: number): number {
  const values = [a ?? 0, b ?? 0].filter((value) => value > 0);
  return values.length > 0 ? Math.min(...values) : 0;
}

function aggregateOpenFragments(
  sibling: TradeEventPayload,
  incoming: TradeEventPayload,
): TradeEventPayload {
  const combinedVolume = sibling.volume + incoming.volume;
  const weightedPrice =
    combinedVolume > 0
      ? (sibling.price * sibling.volume + incoming.price * incoming.volume) /
        combinedVolume
      : incoming.price;
  const combinedEntry = incoming.open_price > 0
    ? incoming.open_price
    : weightedPrice;

  return {
    ...incoming,
    event_type: sibling.event_type === "POSITION_OPENED"
      ? "POSITION_OPENED"
      : incoming.event_type,
    idempotency_key: sibling.idempotency_key,
    volume: combinedVolume,
    price: combinedEntry,
    open_price: combinedEntry,
    total_volume: Math.max(
      incoming.total_volume,
      sibling.total_volume,
      combinedVolume,
    ),
  };
}

function isBreakEvenUpdate(payload: TradeEventPayload): boolean {
  if (
    payload.event_type !== "SL_UPDATED" &&
    payload.event_type !== "SL_AND_TP_UPDATED"
  ) return false;
  const entryPrice = payload.open_price > 0
    ? payload.open_price
    : payload.price;
  return Boolean(
    payload.direction &&
    isBreakEvenFromSl({
      direction: payload.direction,
      entryPrice,
      stopLoss: payload.sl,
    }),
  );
}

function isTp1Partial(payload: TradeEventPayload): boolean {
  const entryPrice = payload.open_price ?? 0;
  if (
    payload.event_type !== "POSITION_PARTIALLY_CLOSED" ||
    !payload.direction ||
    entryPrice <= 0 ||
    payload.price <= 0
  ) return false;
  const pips = calculatePips(
    entryPrice,
    payload.price,
    payload.symbol,
    payload.direction,
  );
  return pips > 20 && pips < 40;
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
    let marketOrderClassification: MarketOrderClassification | undefined;
    let pendingUpdateClassification:
      PendingOrderUpdateClassification | undefined;

    // A pending-order execution creates both an order-filled callback and a
    // deal-open callback in MT5. Keep the deal in history for position
    // tracking, but suppress its second BUY NOW / SELL NOW notification.
    if (isPendingOrderExecution(payload)) {
      const duplicate = deps.dedup.check(payload.idempotency_key);
      if (!duplicate.isDuplicate) {
        try {
          deps.dedup.record(payload);
        } catch {
          // A concurrent callback recorded the same deal first.
        }
      }
      deps.audit.log(
        payload.idempotency_key,
        "pending_execution_notification_suppressed",
      );
      const response: RelayResponse = {
        ok: true,
        duplicate: duplicate.isDuplicate,
        accepted: false,
      };
      res.status(200).json(response);
      return;
    }

    // Step 2: Dedup check
    const dedupResult = deps.dedup.check(payload.idempotency_key);
    if (dedupResult.isDuplicate) {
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

    if (
      (payload.event_type === "POSITION_OPENED" ||
        payload.event_type === "POSITION_INCREASED") &&
      payload.direction
    ) {
      marketOrderClassification = classifyMarketOrderFromHistory(
        payload,
        deps.dedup.getExecutionHistory(payload.symbol, payload.direction),
      );
    }

    if (
      payload.event_type === "PENDING_ORDER_UPDATED" &&
      payload.order_ticket
    ) {
      pendingUpdateClassification = classifyPendingOrderUpdate(
        payload,
        deps.dedup.getLatestPendingOrderState(payload.order_ticket),
      );
    }

    // Step 3: Record in dedup table (before sending to prevent race)
    try {
      deps.dedup.record(payload);
    } catch (err) {
      // If insert fails due to unique constraint, it's a concurrent duplicate
      deps.audit.log(payload.idempotency_key, "concurrent_duplicate");

      const response: RelayResponse = {
        ok: true,
        duplicate: true,
        accepted: true,
      };
      res.status(200).json(response);
      return;
    }

    // Step 4: Broker fragmentation — if a prior close-family event was just
    // sent for this position, edit that message with combined volume/price
    // instead of sending a new one.
    let aggregationSibling: {
      idempotencyKey: string;
      messageId: string;
      payload: TradeEventPayload;
    } | null = null;
    let crossPositionStopLossAggregation = false;
    let effectivePayload = payload;
    if (isBreakEvenUpdate(payload) && payload.position_id) {
      const partial = deps.dedup.findRecentPartialForBreakEven(
        payload.position_id,
        TP1_BREAK_EVEN_EDIT_WINDOW_SECONDS,
      );
      if (partial && isTp1Partial(partial.payload)) {
        effectivePayload = {
          ...partial.payload,
          sl: payload.sl,
          tp: payload.tp,
          market_price: payload.market_price,
          raw: {
            ...partial.payload.raw,
            tp1_be_confirmed: true,
          },
        };
        aggregationSibling = partial;
      }
    } else if (isCloseFamily(payload.event_type) && payload.position_id) {
      let sibling = deps.dedup.findRecentCloseSibling(
        payload.position_id,
        FRAGMENT_AGGREGATION_WINDOW_SECONDS,
      );
      if (
        !sibling &&
        payload.event_type === "STOP_LOSS_TRIGGERED" &&
        payload.direction &&
        payload.sl > 0
      ) {
        sibling = deps.dedup.findRecentStopLossCampaignSibling(
          payload.symbol,
          payload.direction,
          payload.sl,
          STOP_LOSS_CAMPAIGN_AGGREGATION_WINDOW_SECONDS,
        );
        crossPositionStopLossAggregation =
          sibling !== null &&
          sibling.payload.position_id !== payload.position_id;
      }
      if (sibling) {
        effectivePayload = aggregateCloseFragments(
          sibling.payload,
          payload,
          crossPositionStopLossAggregation,
        );
        aggregationSibling = sibling;
      }
    } else if (
      (payload.event_type === "POSITION_OPENED" ||
        payload.event_type === "POSITION_INCREASED") &&
      payload.position_id &&
      payload.order_ticket
    ) {
      const sibling = deps.dedup.findRecentOpenSibling(
        payload.position_id,
        payload.order_ticket,
        OPEN_FRAGMENT_AGGREGATION_WINDOW_SECONDS,
      );
      if (sibling) {
        effectivePayload = aggregateOpenFragments(sibling.payload, payload);
        aggregationSibling = sibling;
        marketOrderClassification = { kind: "new_order" };
      }
    }

    // Step 5: For close events, calculate overall P&L including previous partial closes
    let overallProfitable: boolean | null = null;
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
        if (
          aggregationSibling &&
          prev.idempotency_key === aggregationSibling.idempotencyKey
        ) continue;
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

    // For fresh signals, publish the native sticker before the text.
    const originalPositionVolume = crossPositionStopLossAggregation
      ? effectivePayload.total_volume
      : effectivePayload.position_id
        ? deps.dedup.getOriginalPositionVolume(effectivePayload.position_id)
        : null;
    const message = formatTelegramMessage(
      effectivePayload,
      overallProfitable,
      marketOrderClassification,
      originalPositionVolume,
    );
    const stickerResult = resolveSticker(
      effectivePayload,
      marketOrderClassification,
      pendingUpdateClassification,
    );
    let messageId: string | undefined;
    // Fragment aggregation edits an existing text message whose original
    // sticker (if any) is already attached. Don't send another sticker for
    // the follow-up fragments, or the user sees duplicate stickers.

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
        deps.dedup.updateMessageId(payload.idempotency_key, textMessageId);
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
      if (aggregationSibling) {
        await deps.telegram.editMessage(aggregationSibling.messageId, message);
        messageId = aggregationSibling.messageId;
        if (deps.discord) {
          const discordMessageId = deps.dedup.getDiscordMessageId(
            aggregationSibling.idempotencyKey,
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
                `sibling=${aggregationSibling.idempotencyKey} message_id=${discordMessageId}`,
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
        deps.dedup.updateAggregatedPayload(aggregationSibling.idempotencyKey, {
            ...effectivePayload,
            idempotency_key: aggregationSibling.idempotencyKey,
        });
        deps.dedup.updateMessageId(
          payload.idempotency_key,
          aggregationSibling.messageId,
        );
        deps.audit.log(
          payload.idempotency_key,
          "telegram_edited",
          `sibling=${aggregationSibling.idempotencyKey} message_id=${aggregationSibling.messageId}`,
        );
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

    if (deps.discord && !aggregationSibling) {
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
