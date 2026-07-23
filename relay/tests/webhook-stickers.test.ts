import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import type Database from "better-sqlite3";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";
import { AUTOMATED_STICKERS } from "../src/formatters/sticker-catalog.js";

describe("Automated signal sticker delivery", () => {
  let app: ReturnType<typeof createApp>;
  let db: Database.Database;
  let telegram: StubTelegramService;

  beforeEach(() => {
    db = createTestDb();
    telegram = new StubTelegramService();
    app = createApp({ db, webhookSecret: TEST_SECRET, telegram });
  });

  async function post(overrides: Parameters<typeof buildPayload>[0]) {
    const body = JSON.stringify(buildPayload(overrides));
    return request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);
  }

  it("sends the BUY sticker before the entry message", async () => {
    await post({
      direction: "BUY",
      idempotency_key: "sticker-buy",
    });

    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.sentStickers[0]).toBe(AUTOMATED_STICKERS.buy.fileId);
    expect(telegram.sentStickerReplyTo[0]).toBeUndefined();
    expect(telegram.sentEvents).toEqual(["sticker", "message"]);
  });

  it("sends TP1 for the first profitable partial", async () => {
    await post({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4178,
      position_id: "tp-position",
      total_volume: 0.03,
      volume: 0.02,
      idempotency_key: "sticker-tp1",
      comment: "Nexus L-OB continuation",
    });

    expect(telegram.sentMessages[0]).toContain("TP1");
    expect(telegram.sentStickers[0]).toBe(
      AUTOMATED_STICKERS.continuationTp1.fileId,
    );
  });

  it("sends Full TP for a profitable final close", async () => {
    await post({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4200,
      position_id: "full-tp-position",
      idempotency_key: "sticker-full-tp",
      comment: "Nexus L-OB continuation",
    });

    expect(telegram.sentStickers[0]).toBe(
      AUTOMATED_STICKERS.continuationFullTp.fileId,
    );
  });

  it("sends SL Hit for a losing stop exit", async () => {
    await post({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4160,
      sl: 4160,
      position_id: "sl-position",
      idempotency_key: "sticker-sl",
    });

    expect(telegram.sentStickers[0]).toBe(
      AUTOMATED_STICKERS.stopLoss.fileId,
    );
  });
});
