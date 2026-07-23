import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";
import type Database from "better-sqlite3";
import { PERSONAL_STICKERS } from "../src/formatters/sticker-catalog.js";

describe("Pending Order Lifecycle", () => {
  let app: ReturnType<typeof createApp>;
  let db: Database.Database;
  let telegram: StubTelegramService;

  beforeEach(() => {
    db = createTestDb();
    telegram = new StubTelegramService();
    app = createApp({ db, webhookSecret: TEST_SECRET, telegram });
  });

  // Test 6: Create buy limit / sell limit / buy stop / sell stop
  it("should accept PENDING_ORDER_CREATED", async () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_CREATED",
      direction: "BUY",
      price: 3200.0,
      volume: 0.1,
      position_id: null,
      deal_ticket: null,
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
      idempotency_key: "12345678|ord-001|PENDING_ORDER_CREATED|1713100000000",
    });
    const body = JSON.stringify(payload);

    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(telegram.sentMessages[0]).toContain("Buy Limit");
  });

  // Test 7: Modify pending order price
  it("should accept PENDING_ORDER_UPDATED for price change", async () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_UPDATED",
      direction: "BUY",
      price: 3190.0,
      volume: 0.1,
      position_id: null,
      deal_ticket: null,
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
      idempotency_key: "12345678|ord-001|PENDING_ORDER_UPDATED|1713100001000",
    });
    const body = JSON.stringify(payload);

    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(telegram.sentMessages[0]).toContain("Buy Limit Update");
  });

  // Test 8: Modify pending order SL/TP
  it("should accept PENDING_ORDER_UPDATED for SL/TP change", async () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_UPDATED",
      direction: "SELL",
      price: 3300.0,
      sl: 3310.0,
      tp: 3280.0,
      position_id: null,
      deal_ticket: null,
      raw: { order_type: "ORDER_TYPE_SELL_LIMIT" },
      idempotency_key: "12345678|ord-002|PENDING_ORDER_UPDATED|1713100002000",
    });
    const body = JSON.stringify(payload);

    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(telegram.sentMessages[0]).toContain("3310");
  });

  // Test 9: Cancel pending order
  it("should accept PENDING_ORDER_CANCELLED", async () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_CANCELLED",
      direction: "BUY",
      price: 3200.0,
      volume: 0.1,
      position_id: null,
      deal_ticket: null,
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
      idempotency_key: "12345678|ord-001|PENDING_ORDER_CANCELLED|1713100003000",
    });
    const body = JSON.stringify(payload);

    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(telegram.sentMessages[0]).toContain("Buy Limit Cancelled");
  });

  // Test 10: Pending order fills into live position
  it("should accept PENDING_ORDER_FILLED", async () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_FILLED",
      direction: "BUY",
      price: 3200.0,
      volume: 0.1,
      position_id: "530218320",
      deal_ticket: null,
      idempotency_key: "12345678|ord-001|PENDING_ORDER_FILLED|1713100004000",
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
    });
    const body = JSON.stringify(payload);

    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(telegram.sentMessages[0]).toContain("Buy Limit Activated");
    expect(telegram.sentMessages[0]).not.toContain("Buy Now");
  });

  it("suppresses duplicate market-entry notifications for every pending type", async () => {
    const orderTypes = [
      "ORDER_TYPE_BUY_LIMIT",
      "ORDER_TYPE_SELL_LIMIT",
      "ORDER_TYPE_BUY_STOP",
      "ORDER_TYPE_SELL_STOP",
    ];
    for (const [index, orderType] of orderTypes.entries()) {
      const payload = buildPayload({
        event_type: "POSITION_OPENED",
        direction: orderType.includes("BUY") ? "BUY" : "SELL",
        raw: { order_type: orderType },
        idempotency_key: `12345678|pending-fill-deal-${index}`,
      });
      const body = JSON.stringify(payload);

      const res = await request(app)
        .post("/webhooks/mt5/events")
        .set(makeHeaders(body))
        .send(body);

      expect(res.status).toBe(200);
      expect(res.body.accepted).toBe(false);
      const stored = db.prepare(
        "SELECT event_type FROM processed_events WHERE idempotency_key = ?",
      ).get(payload.idempotency_key) as { event_type: string } | undefined;
      expect(stored?.event_type).toBe("POSITION_OPENED");
    }
    expect(telegram.sentMessages).toHaveLength(0);
  });

  it("uses entry-update and TP/SL stickers according to changed fields", async () => {
    async function post(payload: ReturnType<typeof buildPayload>) {
      const body = JSON.stringify(payload);
      return request(app)
        .post("/webhooks/mt5/events")
        .set(makeHeaders(body))
        .send(body);
    }

    const common = {
      event_type: "PENDING_ORDER_CREATED" as const,
      order_ticket: "PENDING-SMART",
      position_id: null,
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
      price: 4164,
      sl: 4156,
      tp: 4180,
    };
    await post(buildPayload({
      ...common,
      idempotency_key: "pending-smart-created",
    }));
    await post(buildPayload({
      ...common,
      event_type: "PENDING_ORDER_UPDATED",
      price: 4165,
      idempotency_key: "pending-smart-entry",
    }));

    expect(telegram.sentStickers).toEqual([
      PERSONAL_STICKERS.buyLimit.fileId,
      PERSONAL_STICKERS.buyLimitEntryUpdated.fileId,
    ]);

    await post(buildPayload({
      ...common,
      event_type: "PENDING_ORDER_UPDATED",
      price: 4165,
      sl: 4158,
      idempotency_key: "pending-smart-protection",
    }));

    expect(telegram.sentStickers).toEqual([
      PERSONAL_STICKERS.buyLimit.fileId,
      PERSONAL_STICKERS.buyLimitEntryUpdated.fileId,
      PERSONAL_STICKERS.tpSlSet.fileId,
    ]);
  });
});
