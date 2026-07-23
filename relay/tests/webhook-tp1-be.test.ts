import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type Database from "better-sqlite3";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { PERSONAL_STICKERS } from "../src/formatters/sticker-catalog.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";

describe("TP1 and break-even workflow", () => {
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

  it("uses BE Set at 20 pips and TP1 BE Set above 20 pips", async () => {
    await post({
      event_type: "SL_UPDATED",
      position_id: "BE-LOW",
      direction: "BUY",
      open_price: 4170,
      market_price: 4172,
      price: 4170,
      sl: 4170,
      idempotency_key: "be-low",
    });
    await post({
      event_type: "SL_UPDATED",
      position_id: "BE-HIGH",
      direction: "BUY",
      open_price: 4170,
      market_price: 4172.1,
      price: 4170,
      sl: 4170,
      idempotency_key: "be-high",
    });

    expect(telegram.sentStickers).toEqual([
      PERSONAL_STICKERS.moveSlToBreakEven.fileId,
      PERSONAL_STICKERS.tp1.fileId,
    ]);
    expect(telegram.sentMessages[0]).toContain("Break-Even Set");
    expect(telegram.sentMessages[1]).toContain("TP1: Stop Loss to Break-Even");
  });

  it("edits TP1 after BE confirmation without sending a second sticker", async () => {
    await post({
      event_type: "POSITION_PARTIALLY_CLOSED",
      position_id: "TP1-BE",
      direction: "BUY",
      open_price: 4170,
      price: 4173,
      sl: 4162,
      tp: 4190,
      volume: 0.5,
      total_volume: 1.5,
      idempotency_key: "tp1-partial",
    });
    const beResponse = await post({
      event_type: "SL_UPDATED",
      position_id: "TP1-BE",
      direction: "BUY",
      open_price: 4170,
      market_price: 4173,
      price: 4170,
      sl: 4170,
      tp: 4190,
      volume: 1.5,
      idempotency_key: "tp1-be-update",
    });

    expect(beResponse.status).toBe(200);
    expect(telegram.sentStickers).toHaveLength(1);
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain(
      "Partial Take Profit, Stop Loss to Break-Even",
    );
    expect(telegram.sentMessages[0]).toContain(
      "Volume \u624B\u6570\uFF1A100% \u6B63\u5E38",
    );
    expect(telegram.sentMessages[0]).toContain(
      "Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A25% \u56DB\u5206\u4E4B\u4E00",
    );
    expect(telegram.sentMessages[0]).toContain("PIPS \u76C8\u5229\u70B9\uFF1A+30.0");
  });

  it("remembers original volume when TP1 itself is broker-fragmented", async () => {
    await post({
      event_type: "POSITION_PARTIALLY_CLOSED",
      position_id: "TP1-FRAGMENTED",
      direction: "BUY",
      open_price: 4170,
      price: 4173,
      volume: 0.25,
      total_volume: 1.75,
      idempotency_key: "tp1-fragment-one",
    });
    await post({
      event_type: "POSITION_PARTIALLY_CLOSED",
      position_id: "TP1-FRAGMENTED",
      direction: "BUY",
      open_price: 4170,
      price: 4173,
      volume: 0.25,
      total_volume: 1.5,
      idempotency_key: "tp1-fragment-two",
    });
    await post({
      event_type: "SL_UPDATED",
      position_id: "TP1-FRAGMENTED",
      direction: "BUY",
      open_price: 4170,
      market_price: 4173,
      price: 4170,
      sl: 4170,
      volume: 1.5,
      idempotency_key: "tp1-fragment-be",
    });

    expect(telegram.sentStickers).toHaveLength(1);
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(2);
    expect(telegram.sentMessages[0]).toContain(
      "Volume \u624B\u6570\uFF1A100% \u6B63\u5E38",
    );
    expect(telegram.sentMessages[0]).toContain(
      "Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A25% \u56DB\u5206\u4E4B\u4E00",
    );
  });
});
