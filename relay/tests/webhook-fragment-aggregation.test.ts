import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { createTestDb } from "../src/db/database.js";
import { StubTelegramService } from "../src/services/telegram.js";
import { buildPayload, makeHeaders, TEST_SECRET } from "./helpers.js";
import type Database from "better-sqlite3";

describe("Broker Fragment Aggregation", () => {
  let app: ReturnType<typeof createApp>;
  let db: Database.Database;
  let telegram: StubTelegramService;

  beforeEach(() => {
    db = createTestDb();
    telegram = new StubTelegramService();
    app = createApp({ db, webhookSecret: TEST_SECRET, telegram });
  });

  async function post(payload: ReturnType<typeof buildPayload>) {
    const body = JSON.stringify(payload);
    return request(app)
      .post("/webhooks/mt5/events")
      .set(makeHeaders(body))
      .send(body);
  }

  class StubDiscordService {
    readonly sentMessages: string[] = [];
    readonly editedMessages: { messageId: string; text: string }[] = [];
    private counter = 10_000;

    async sendMessage(text: string): Promise<string> {
      this.sentMessages.push(text);
      return `discord-${this.counter++}`;
    }

    async editMessage(messageId: string, text: string): Promise<void> {
      this.editedMessages.push({ messageId, text });
      const index = Number(messageId.replace("discord-", "")) - 10_000;
      if (index >= 0) this.sentMessages[index] = text;
    }
  }

  it("collapses a 2.00-lot TP fill split into 2x1.00 fragments into one Telegram message", async () => {
    // Fragment 1 — broker fills 1.00 of 2.00 at TP
    const frag1 = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      open_price: 3234.56,
      total_volume: 1.0,
      position_id: "P-2LOT",
      deal_ticket: "deal-1",
      idempotency_key: "acct|deal-1",
      reason: "TP",
    });
    const r1 = await post(frag1);
    expect(r1.status).toBe(200);
    expect(telegram.sentMessages).toHaveLength(1);

    // Fragment 2 — remaining 1.00 at TP, arrives milliseconds later
    const frag2 = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      open_price: 3234.56,
      total_volume: 1.0,
      position_id: "P-2LOT",
      deal_ticket: "deal-2",
      idempotency_key: "acct|deal-2",
      reason: "TP",
    });
    const r2 = await post(frag2);
    expect(r2.status).toBe(200);

    // Still only ONE sent message; the fragment should have edited it.
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);

    // The visible content reflects the full original position without
    // disclosing Ryan's actual lot size.
    expect(telegram.sentMessages[0]).toContain("100% \u6B63\u5E38");
    expect(telegram.sentMessages[0]).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100%");
    // Second response should reuse the first message_id.
    expect(r2.body.message_id).toBe(r1.body.message_id);
  });

  it("aggregates 3 fragments into a single message", async () => {
    for (let i = 1; i <= 3; i++) {
      const p = buildPayload({
        event_type: "TAKE_PROFIT_TRIGGERED",
        direction: "SELL",
        volume: 0.5,
        price: 3200.0,
        open_price: 3220.0,
        total_volume: 0.5,
        position_id: "P-FRAG3",
        deal_ticket: `d-${i}`,
        idempotency_key: `acct|d-${i}`,
        reason: "TP",
      });
      const r = await post(p);
      expect(r.status).toBe(200);
    }
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(2);
    expect(telegram.sentMessages[0]).toContain("75% \u56DB\u5206\u4E4B\u4E09");
    expect(telegram.sentMessages[0]).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100%");
  });

  it("does NOT aggregate close events across different positions", async () => {
    const a = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      position_id: "POS-A",
      deal_ticket: "da",
      idempotency_key: "acct|da",
      reason: "TP",
    });
    const b = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      position_id: "POS-B",
      deal_ticket: "db",
      idempotency_key: "acct|db",
      reason: "TP",
    });
    await post(a);
    await post(b);
    expect(telegram.sentMessages).toHaveLength(2);
    expect(telegram.editedMessages).toHaveLength(0);
  });

  it("combines layered positions that hit the same Stop Loss", async () => {
    const firstLayer = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      symbol: "XAUUSD",
      volume: 2,
      price: 4161.95,
      open_price: 4171,
      sl: 4162,
      total_volume: 2,
      position_id: "LAYER-SL-A",
      deal_ticket: "layer-sl-a",
      idempotency_key: "acct|layer-sl-a",
      reason: "SL",
    });
    const secondLayer = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      symbol: "XAUUSD",
      volume: 2,
      price: 4161.95,
      open_price: 4165,
      sl: 4162,
      total_volume: 2,
      position_id: "LAYER-SL-B",
      deal_ticket: "layer-sl-b",
      idempotency_key: "acct|layer-sl-b",
      reason: "SL",
    });

    const first = await post(firstLayer);
    const second = await post(secondLayer);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    expect(telegram.sentStickers).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain("Stop Loss Hit");
    expect(telegram.sentMessages[0]).toContain(
      "1st Entry \u5165\u573A\uFF1A4171.00",
    );
    expect(telegram.sentMessages[0]).toContain(
      "Additional Entry \u5165\u573A\uFF1A4165.00",
    );
    expect(telegram.sentMessages[0].match(
      /Volume \u624B\u6570\uFF1A100% \u6B63\u5E38/g,
    )).toHaveLength(2);
    expect(telegram.sentMessages[0]).toContain(
      "PIPS \u76C8\u5229\u70B9\uFF1A-90.5 PIPS & -30.5 PIPS",
    );
    expect(telegram.sentMessages[0]).toContain(
      "Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100% \u5168\u90E8",
    );
    expect(second.body.message_id).toBe(first.body.message_id);
  });

  it("aggregates opening fills from the same MT5 order", async () => {
    const o1 = buildPayload({
      event_type: "POSITION_OPENED",
      direction: "BUY",
      volume: 1.0,
      price: 3234.56,
      position_id: "P-OPEN",
      deal_ticket: "o1",
      idempotency_key: "acct|o1",
    });
    const o2 = buildPayload({
      event_type: "POSITION_INCREASED",
      direction: "BUY",
      volume: 1.0,
      price: 3234.56,
      position_id: "P-OPEN",
      deal_ticket: "o2",
      idempotency_key: "acct|o2",
    });
    await post(o1);
    await post(o2);
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain("100% \u6B63\u5E38");
    expect(telegram.sentMessages[0]).not.toContain("Add Buy Position");
  });

  it("does not aggregate genuine add layers with a different order ticket", async () => {
    await post(buildPayload({
      event_type: "POSITION_OPENED",
      direction: "BUY",
      volume: 1,
      position_id: "P-LAYER",
      order_ticket: "ORDER-1",
      deal_ticket: "layer-1",
      idempotency_key: "acct|layer-1",
    }));
    await post(buildPayload({
      event_type: "POSITION_INCREASED",
      direction: "BUY",
      volume: 1,
      position_id: "P-LAYER",
      order_ticket: "ORDER-2",
      deal_ticket: "layer-2",
      idempotency_key: "acct|layer-2",
    }));

    expect(telegram.sentMessages).toHaveLength(2);
    expect(telegram.editedMessages).toHaveLength(0);
    expect(telegram.sentMessages[1]).toContain("Add Buy Position");
  });

  it("sends only ONE sticker when a BE close arrives as two fragments", async () => {
    // Two fragments of the same BE close, arriving within the aggregation
    // window. Each fragment on its own resolves to the BE sticker. The second
    // fragment must edit the first text message and NOT send a second sticker.
    const frag1 = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      volume: 1.0,
      price: 3235.06,
      open_price: 3234.56,
      sl: 3235.06,
      total_volume: 1.0,
      position_id: "P-BE-FRAG",
      deal_ticket: "be-1",
      idempotency_key: "acct|be-1",
      reason: "SL",
    });
    const frag2 = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      volume: 1.0,
      price: 3235.06,
      open_price: 3234.56,
      sl: 3235.06,
      total_volume: 1.0,
      position_id: "P-BE-FRAG",
      deal_ticket: "be-2",
      idempotency_key: "acct|be-2",
      reason: "SL",
    });

    const r1 = await post(frag1);
    expect(r1.status).toBe(200);
    const r2 = await post(frag2);
    expect(r2.status).toBe(200);

    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    // Critical: exactly one sticker, not two.
    expect(telegram.sentStickers).toHaveLength(1);
  });

  it("sends only ONE sticker across 3 partial-close fragments", async () => {
    // Three broker fragments of a profitable partial close. Each fragment
    // individually resolves to a TP-tier sticker. Only the first should
    // actually be sent; subsequent fragments just edit the text.
    for (let i = 1; i <= 3; i++) {
      const p = buildPayload({
        event_type: "POSITION_PARTIALLY_CLOSED",
        direction: "BUY",
        volume: 0.5,
        price: 3237.56, // +30 pips → tp1 tier
        open_price: 3234.56,
        total_volume: 0.5,
        position_id: "P-PARTIAL-FRAG",
        deal_ticket: `pc-${i}`,
        idempotency_key: `acct|pc-${i}`,
        reason: "MANUAL",
      });
      const r = await post(p);
      expect(r.status).toBe(200);
    }
    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(2);
    expect(telegram.sentStickers).toHaveLength(1);
  });

  it("promotes a fragmented PARTIAL+CLOSE sequence into a single close message", async () => {
    const partial = buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      open_price: 3234.56,
      total_volume: 1.0, // remaining after this fragment
      position_id: "P-PARTIAL-CLOSE",
      deal_ticket: "dp1",
      idempotency_key: "acct|dp1",
      reason: "MANUAL",
    });
    const full = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      volume: 1.0,
      price: 3250.0,
      open_price: 3234.56,
      total_volume: 1.0,
      position_id: "P-PARTIAL-CLOSE",
      deal_ticket: "dp2",
      idempotency_key: "acct|dp2",
      reason: "MANUAL",
    });
    await post(partial);
    await post(full);

    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain("100% \u6B63\u5E38");
    expect(telegram.sentMessages[0]).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100%");
  });

  it("preserves full MFE and edits Discord when a BE close is broker-split", async () => {
    const discord = new StubDiscordService();
    app = createApp({
      db,
      webhookSecret: TEST_SECRET,
      telegram,
      discord: discord as never,
    });

    const frag1 = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "SELL",
      symbol: "XAUUSD",
      volume: 1,
      price: 4131.0,
      open_price: 4131.16,
      sl: 4130.8,
      tp: 4111,
      total_volume: 1,
      position_id: "P-BE-MFE-FRAG",
      deal_ticket: "be-mfe-1",
      idempotency_key: "acct|be-mfe-1",
      mfe_low: 4126.14,
      mfe_high: 4132.43,
      reason: "SL",
    });
    const frag2 = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "SELL",
      symbol: "XAUUSD",
      volume: 0.5,
      price: 4131.02,
      open_price: 4131.16,
      sl: 4130.8,
      tp: 4111,
      total_volume: 0.5,
      position_id: "P-BE-MFE-FRAG",
      deal_ticket: "be-mfe-2",
      idempotency_key: "acct|be-mfe-2",
      mfe_low: 4131.02,
      mfe_high: 4131.16,
      reason: "SL",
    });

    await post(frag1);
    await post(frag2);

    expect(telegram.sentMessages).toHaveLength(1);
    expect(telegram.editedMessages).toHaveLength(1);
    expect(telegram.sentMessages[0]).toContain(
      "Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+65 PIPS",
    );
    expect(discord.sentMessages).toHaveLength(1);
    expect(discord.editedMessages).toHaveLength(1);
    expect(discord.sentMessages[0]).toContain(
      "Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+65 PIPS",
    );
  });
});
