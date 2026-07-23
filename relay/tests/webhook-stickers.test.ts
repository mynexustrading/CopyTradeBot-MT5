import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import type Database from "better-sqlite3";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { PERSONAL_STICKERS } from "../src/formatters/sticker-catalog.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";

describe("Personal native sticker delivery", () => {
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

  it("sends each sticker before its text message", async () => {
    await post({ direction: "BUY", idempotency_key: "personal-buy" });
    await post({
      direction: "SELL",
      position_id: "sell-position",
      idempotency_key: "personal-sell",
    });

    expect(telegram.sentStickers).toEqual([
      PERSONAL_STICKERS.buy.fileId,
      PERSONAL_STICKERS.sell.fileId,
    ]);
    expect(telegram.sentStickerReplyTo).toEqual([undefined, undefined]);
    expect(telegram.sentEvents).toEqual([
      "sticker",
      "message",
      "sticker",
      "message",
    ]);
  });

  it("uses the add-layer sticker when execution history matches", async () => {
    await post({
      direction: "BUY",
      position_id: "layer-one",
      price: 3234.5,
      sl: 3233,
      idempotency_key: "personal-layer-one",
    });
    await post({
      direction: "BUY",
      position_id: "layer-two",
      price: 3240,
      sl: 3233,
      idempotency_key: "personal-layer-two",
    });

    expect(telegram.sentStickers[1]).toBe(PERSONAL_STICKERS.buyLayer.fileId);
  });

  it("uses a TP sticker for a profitable partial", async () => {
    await post({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4400,
      price: 4403,
      position_id: "partial-position",
      idempotency_key: "personal-tp1",
    });

    expect(telegram.sentStickers[0]).toBe(PERSONAL_STICKERS.tp1.fileId);
  });

  it("uses Move SL to BE for a protective update", async () => {
    await post({
      event_type: "SL_UPDATED",
      direction: "BUY",
      open_price: 4400,
      price: 4400,
      sl: 4400,
      idempotency_key: "personal-be-update",
    });

    expect(telegram.sentStickers[0]).toBe(
      PERSONAL_STICKERS.moveSlToBreakEven.fileId,
    );
  });

  it("uses the correct order-entry sticker", async () => {
    await post({
      event_type: "PENDING_ORDER_CREATED",
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
      idempotency_key: "personal-buy-limit",
    });

    expect(telegram.sentStickers[0]).toBe(PERSONAL_STICKERS.buyLimit.fileId);
  });

  it("does not send text when the preceding sticker fails", async () => {
    telegram.sendSticker = async () => {
      throw new Error("sticker failure");
    };

    const response = await post({
      direction: "BUY",
      idempotency_key: "personal-sticker-failure",
    });

    expect(response.status).toBe(502);
    expect(response.body.accepted).toBe(false);
    expect(telegram.sentMessages).toHaveLength(0);
  });
});
