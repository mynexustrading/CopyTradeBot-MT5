import type Database from "better-sqlite3";
import type { TradeEventPayload } from "../types.js";

export interface DedupResult {
  readonly isDuplicate: boolean;
  readonly status: "missing" | "pending" | "delivered";
  readonly existingMessageId?: string;
}

export class DedupService {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  check(idempotencyKey: string): DedupResult {
    const row = this.db
      .prepare(
        "SELECT telegram_message_id, delivery_status FROM processed_events WHERE idempotency_key = ?",
      )
      .get(idempotencyKey) as
      | {
          telegram_message_id: string | null;
          delivery_status: "pending" | "delivered";
        }
      | undefined;

    if (row) {
      return {
        isDuplicate: true,
        status: row.delivery_status,
        existingMessageId: row.telegram_message_id ?? undefined,
      };
    }

    return { isDuplicate: false, status: "missing" };
  }

  getDiscordMessageId(idempotencyKey: string): string | null {
    const row = this.db
      .prepare(
        "SELECT discord_message_id FROM processed_events WHERE idempotency_key = ?",
      )
      .get(idempotencyKey) as
      | { discord_message_id: string | null }
      | undefined;

    return row?.discord_message_id ?? null;
  }

  record(payload: TradeEventPayload): void {
    this.db
      .prepare(
        `INSERT INTO processed_events
           (idempotency_key, event_type, payload, delivery_status)
         VALUES (@key, @type, @payload, 'pending')`,
      )
      .run({
        key: payload.idempotency_key,
        type: payload.event_type,
        payload: JSON.stringify(payload),
      });
  }

  /** Find all previous close events for a position to calculate overall P&L */
  getPositionCloses(positionId: string): TradeEventPayload[] {
    const rows = this.db
      .prepare(
        `SELECT payload FROM processed_events
         WHERE event_type IN ('POSITION_PARTIALLY_CLOSED', 'POSITION_CLOSED')
         AND json_extract(payload, '$.position_id') = ?`,
      )
      .all(positionId) as { payload: string }[];

    return rows.map((r) => JSON.parse(r.payload) as TradeEventPayload);
  }

  getPositionEntry(positionId: string): TradeEventPayload | null {
    const row = this.db
      .prepare(
        `SELECT payload FROM processed_events
         WHERE event_type = 'POSITION_OPENED'
         AND json_extract(payload, '$.position_id') = ?
         ORDER BY received_at ASC, rowid ASC
         LIMIT 1`,
      )
      .get(positionId) as { payload: string } | undefined;

    return row ? JSON.parse(row.payload) as TradeEventPayload : null;
  }

  /**
   * Return the next strategy take-profit tier for a partial close.
   * Recent rows are excluded because brokers can split one close into
   * multiple deal fragments that the webhook aggregates into one message.
   */
  getNextPartialTakeProfitLevel(
    positionId: string,
    aggregatedSiblingKey?: string | null,
  ): 1 | 2 {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM processed_events
         WHERE event_type = 'POSITION_PARTIALLY_CLOSED'
         AND json_extract(payload, '$.position_id') = ?
         AND telegram_message_id IS NOT NULL
         AND (? IS NULL OR idempotency_key != ?)`,
      )
      .get(
        positionId,
        aggregatedSiblingKey ?? null,
        aggregatedSiblingKey ?? null,
      ) as {
        count: number;
      };

    return Math.min(row.count + 1, 2) as 1 | 2;
  }

  /**
   * Find the most recent close-family event for the same position within the
   * given window. Used to aggregate broker-fragmented fills (e.g. a 2.00 lot
   * TP closed as 2x1.00 deals within milliseconds of each other).
   */
  findRecentCloseSibling(
    positionId: string,
    windowSeconds: number,
    incomingPrice: number,
  ): {
    idempotencyKey: string;
    messageId: string;
    payload: TradeEventPayload;
  } | null {
    const row = this.db
      .prepare(
        `SELECT idempotency_key, telegram_message_id, payload
         FROM processed_events
         WHERE event_type IN (
           'POSITION_PARTIALLY_CLOSED',
           'POSITION_CLOSED',
           'STOP_LOSS_TRIGGERED',
           'TAKE_PROFIT_TRIGGERED'
         )
         AND json_extract(payload, '$.position_id') = ?
         AND ABS(json_extract(payload, '$.price') - ?) <= 0.20
         AND telegram_message_id IS NOT NULL
         AND received_at >= datetime('now', ?)
         ORDER BY received_at ASC, rowid ASC
         LIMIT 1`,
      )
      .get(positionId, incomingPrice, `-${windowSeconds} seconds`) as
      | {
          idempotency_key: string;
          telegram_message_id: string;
          payload: string;
        }
      | undefined;

    if (!row) return null;
    return {
      idempotencyKey: row.idempotency_key,
      messageId: row.telegram_message_id,
      payload: JSON.parse(row.payload) as TradeEventPayload,
    };
  }

  /** Persist the aggregated payload back to the sibling row so subsequent
   *  fragments continue to aggregate against the combined state. */
  updateAggregatedPayload(
    idempotencyKey: string,
    aggregated: TradeEventPayload,
  ): void {
    this.db
      .prepare(
        "UPDATE processed_events SET payload = @payload WHERE idempotency_key = @key",
      )
      .run({ payload: JSON.stringify(aggregated), key: idempotencyKey });
  }

  markDelivered(idempotencyKey: string, messageId: string): void {
    this.db
      .prepare(
        `UPDATE processed_events
         SET telegram_message_id = @msgId, delivery_status = 'delivered'
         WHERE idempotency_key = @key`,
      )
      .run({ msgId: messageId, key: idempotencyKey });
  }

  updateMessageId(idempotencyKey: string, messageId: string): void {
    this.markDelivered(idempotencyKey, messageId);
  }

  updateDiscordMessageId(idempotencyKey: string, messageId: string): void {
    this.db
      .prepare(
        "UPDATE processed_events SET discord_message_id = @msgId WHERE idempotency_key = @key",
      )
      .run({ msgId: messageId, key: idempotencyKey });
  }

  remove(idempotencyKey: string): void {
    this.db
      .prepare("DELETE FROM processed_events WHERE idempotency_key = ?")
      .run(idempotencyKey);
  }
}
