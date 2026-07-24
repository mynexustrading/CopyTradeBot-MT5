import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import type Database from "better-sqlite3";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";
import { AUTOMATED_STICKERS } from "../src/formatters/sticker-catalog.js";

describe("Vantage signal restrictions", () => {
  let app: ReturnType<typeof createApp>;
  let db: Database.Database;
  let telegram: StubTelegramService;

  beforeEach(() => {
    db = createTestDb();
    telegram = new StubTelegramService();
    app = createApp({
      db,
      webhookSecret: TEST_SECRET,
      telegram,
      signalFilter: { account: "33940088" },
    });
  });

  it("publishes the configured strategy market execution", async () => {
    const payload = buildPayload({
      account: "33940088",
      magic: 190055,
      event_type: "POSITION_OPENED",
      idempotency_key: "vantage-open-1",
    });
    const body = JSON.stringify(payload);
    const res = await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);

    expect(res.status).toBe(200);
    expect(res.body.accepted).toBe(true);
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain("(ICT 5M)");
  });

  it("publishes approved ICT 15M and FOMO 30M strategies", async () => {
    for (const [magic, label] of [
      [191153, "ICT 15M"],
      [190231, "FOMO 30M"],
    ] as const) {
      const payload = buildPayload({
        account: "33940088",
        magic,
        event_type: "POSITION_OPENED",
        idempotency_key: `vantage-open-${magic}`,
      });
      const body = JSON.stringify(payload);
      const res = await request(app)
        .post("/webhooks/mt5/events")
        .set(makeHeaders(body))
        .send(body);

      expect(res.status).toBe(200);
      expect(res.body.accepted).toBe(true);
      expect(telegram.sentMessages.at(-1)).toContain(`(${label})`);
    }

    expect(telegram.sentMessages.at(-1)).toContain(
      "⚠️ FOMO 30M uses a wider technical Stop Loss",
    );
  });

  it("suppresses another account or magic number", async () => {
    for (const overrides of [
      { account: "99999999", magic: 190055 },
      { account: "33940088", magic: 0 },
    ]) {
      const payload = buildPayload({
        ...overrides,
        event_type: "POSITION_OPENED",
        idempotency_key: `vantage-filter-${overrides.account}-${overrides.magic}`,
      });
      const body = JSON.stringify(payload);
      const res = await request(app)
        .post("/webhooks/mt5/events")
        .set(makeHeaders(body))
        .send(body);

      expect(res.status).toBe(200);
      expect(res.body.accepted).toBe(false);
    }
    expect(telegram.sentMessages).toHaveLength(0);
  });

  it("labels sequential profitable partials TP1 then TP2", async () => {
    const first = buildPayload({
      account: "33940088",
      magic: 190055,
      event_type: "POSITION_PARTIALLY_CLOSED",
      position_id: "vantage-position-1",
      direction: "BUY",
      open_price: 4170,
      price: 4178,
      total_volume: 0.03,
      volume: 0.02,
      idempotency_key: "vantage-tp1",
      comment: "Nexus L-OB continuation",
    });
    const firstBody = JSON.stringify(first);
    await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(firstBody))
      .send(firstBody);

    const second = buildPayload({
      account: "33940088",
      magic: 190055,
      event_type: "POSITION_PARTIALLY_CLOSED",
      position_id: "vantage-position-1",
      direction: "BUY",
      open_price: 4170,
      price: 4186,
      total_volume: 0.01,
      volume: 0.02,
      idempotency_key: "vantage-tp2",
      comment: "Nexus L-OB continuation",
    });
    const secondBody = JSON.stringify(second);
    await request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(secondBody))
      .send(secondBody);

    expect(telegram.sentMessages[0]).toContain("TP1");
    expect(telegram.sentMessages[1]).toContain("TP2");
    expect(telegram.sentStickers[0]).toBe(
      AUTOMATED_STICKERS.continuationTp1.fileId,
    );
    expect(telegram.sentStickers[1]).toBe(
      AUTOMATED_STICKERS.continuationTp2.fileId,
    );
  });
});
