import { describe, it, expect } from "vitest";
import { formatTelegramMessage } from "../src/formatters/telegram-formatter.js";
import { buildPayload } from "./helpers.js";

describe("Telegram Formatter", () => {
  it("formats Ryan's BUY NOW signal with the approved layout", () => {
    const payload = buildPayload({
      event_type: "POSITION_OPENED",
      symbol: "XAUUSD",
      direction: "BUY",
      volume: 2,
      price: 4170,
      sl: 4162,
      tp: 0,
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("<b>🤵‍♂️ Ryan's Signal \u4FE1\u53F7</b>");
    expect(msg).toContain("<b>\u2B50\uFE0F XAUUSD \u9EC4\u91D1\u73B0\u8D27</b>");
    expect(msg).toContain("<b>\u{1F4C8} Buy Now \u505A\u591A</b>");
    expect(msg).toContain("Entry \u5165\u573A\uFF1A4170.00");
    expect(msg).toContain("Stop Loss \u9632\u5B88\uFF1A4162.00");
    expect(msg).toContain("Take Profit \u76EE\u6807\uFF1A\u2014");
    expect(msg).toContain("Volume \u624B\u6570\uFF1A100% \u6B63\u5E38");
    expect(msg).toContain("Time UTC+8\uFF1A");
    expect(msg).toContain("\n\u5317\u4EAC\u65F6\u95F4\uFF1A");
    expect(msg).not.toContain("Position:");
    expect(msg).toContain("<i>\u26A0\uFE0F");
    expect(msg).toMatch(/<i>#XAUUSD #NexusTradingClub #ICTSMC<\/i>$/);
  });

  it("formats SELL NOW symmetrically", () => {
    const payload = buildPayload({
      event_type: "POSITION_OPENED",
      symbol: "EURUSD",
      direction: "SELL",
      volume: 0.5,
      price: 1.0845,
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("<b>\u{1F4C9} Sell Now \u505A\u7A7A</b>");
  });

  it("uses the traded symbol in the hashtag", () => {
    const msg = formatTelegramMessage(buildPayload({ symbol: "BTCUSD" }));
    expect(msg).toMatch(/<i>#BTCUSD #NexusTradingClub #ICTSMC<\/i>$/);
    expect(msg).not.toContain("#XAUUSD");
  });

  it("formats time on separate English and Chinese rows", () => {
    const msg = formatTelegramMessage(buildPayload({
      occurred_at: "2026-07-06T03:35:43.000Z",
    }));

    expect(msg).toContain("Time UTC+8\uFF1A2026-07-06\uFF0C08:35:43");
    expect(msg).toContain(
      "\u5317\u4EAC\u65F6\u95F4\uFF1A2026 \u5E74 7 \u6708 6 \u65E5\uFF0C\u516B\u70B9\u4E09\u5341\u4E94\u5206",
    );
  });

  it.each([
    ["BUY", "\u2795\u{1F4C8} Add Buy Position \u591A\u5355\u52A0\u4ED3"],
    ["SELL", "\u2795\u{1F4C9} Add Sell Position \u7A7A\u5355\u52A0\u4ED3"],
  ] as const)("formats an add-%s position without a NOW label", (direction, label) => {
    const msg = formatTelegramMessage(
      buildPayload({ direction, volume: 0.5, price: 4172, sl: 4162, tp: 0 }),
      undefined,
      { kind: "add_layer" },
    );

    expect(msg).toContain(`<b>${label}</b>`);
    expect(msg).not.toContain("Buy Now");
    expect(msg).not.toContain("Sell Now");
    expect(msg).toContain("Volume \u624B\u6570\uFF1A25% \u56DB\u5206\u4E4B\u4E00");
  });

  it("should format STOP_LOSS_TRIGGERED", () => {
    const payload = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      price: 3228.0,
      tp: 3248.0,
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("Stop Loss Hit");
    expect(msg).toContain("Stop Loss \u9632\u5B88");
    expect(msg).toContain("Take Profit \u76EE\u6807\uFF1A3248.00");
  });

  it("should format TAKE_PROFIT_TRIGGERED", () => {
    const payload = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      sl: 3228.0,
      price: 3248.0,
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("Full TP Hit");
    expect(msg).toContain("Stop Loss \u9632\u5B88\uFF1A3228.00");
    expect(msg).toContain("Take Profit \u76EE\u6807");
  });

  it("should format SL_UPDATED with SL and TP values", () => {
    const payload = buildPayload({
      event_type: "SL_UPDATED",
      sl: 3225.0,
      tp: 3255.0,
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("\u{1F4DD} Stop Loss Update \u9632\u5B88\u66F4\u65B0");
    expect(msg).toContain("3225.00");
    expect(msg).toContain("3255.00");
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", "BUY", "\u{1F4C8} Buy Limit \u9650\u4EF7\u505A\u591A"],
    ["ORDER_TYPE_SELL_LIMIT", "SELL", "\u{1F4C9} Sell Limit \u9650\u4EF7\u505A\u7A7A"],
    ["ORDER_TYPE_BUY_STOP", "BUY", "\u{1F4C8} Buy Stop \u7A81\u7834\u505A\u591A"],
    ["ORDER_TYPE_SELL_STOP", "SELL", "\u{1F4C9} Sell Stop \u7A81\u7834\u505A\u7A7A"],
  ] as const)("formats %s using the Ryan layout", (orderType, direction, label) => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "PENDING_ORDER_CREATED",
      direction,
      order_ticket: "88112233",
      position_id: null,
      deal_ticket: null,
      volume: 2,
      raw: { order_type: orderType },
    }));

    expect(msg).toContain("<b>🤵‍♂️ Ryan's Signal \u4FE1\u53F7</b>");
    expect(msg).toContain(`<b>${label}</b>`);
    expect(msg).toContain("Volume \u624B\u6570\uFF1A100% \u6B63\u5E38");
    expect(msg).not.toContain("Order:");
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", "BUY", "Buy Limit Activated"],
    ["ORDER_TYPE_SELL_LIMIT", "SELL", "Sell Limit Activated"],
    ["ORDER_TYPE_BUY_STOP", "BUY", "Buy Stop Activated"],
    ["ORDER_TYPE_SELL_STOP", "SELL", "Sell Stop Activated"],
  ] as const)("formats a filled %s without a market-entry label", (
    orderType,
    direction,
    label,
  ) => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "PENDING_ORDER_FILLED",
      direction,
      raw: { order_type: orderType },
    }));

    expect(msg).toContain(label);
    expect(msg).toContain("\u6FC0\u6D3B");
    expect(msg).not.toContain("Buy Now");
    expect(msg).not.toContain("Sell Now");
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", "BUY", "\u{1F4C8} Buy Limit Update \u591A\u5355\u9650\u4EF7\u66F4\u65B0"],
    ["ORDER_TYPE_SELL_LIMIT", "SELL", "\u{1F4C9} Sell Limit Update \u7A7A\u5355\u9650\u4EF7\u66F4\u65B0"],
    ["ORDER_TYPE_BUY_STOP", "BUY", "\u{1F4C8} Buy Stop Update \u591A\u5355\u7A81\u7834\u66F4\u65B0"],
    ["ORDER_TYPE_SELL_STOP", "SELL", "\u{1F4C9} Sell Stop Update \u7A7A\u5355\u7A81\u7834\u66F4\u65B0"],
  ] as const)("formats updated %s", (orderType, direction, label) => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "PENDING_ORDER_UPDATED",
      direction,
      volume: 0.5,
      position_id: null,
      raw: { order_type: orderType },
    }));

    expect(msg).toContain(`<b>${label}</b>`);
    expect(msg).toContain("Volume \u624B\u6570\uFF1A25% \u56DB\u5206\u4E4B\u4E00");
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", "BUY", "\u274C Buy Limit Cancelled \u591A\u5355\u9650\u4EF7\u53D6\u6D88"],
    ["ORDER_TYPE_SELL_LIMIT", "SELL", "\u274C Sell Limit Cancelled \u7A7A\u5355\u9650\u4EF7\u53D6\u6D88"],
    ["ORDER_TYPE_BUY_STOP", "BUY", "\u274C Buy Stop Cancelled \u591A\u5355\u7A81\u7834\u53D6\u6D88"],
    ["ORDER_TYPE_SELL_STOP", "SELL", "\u274C Sell Stop Cancelled \u7A7A\u5355\u7A81\u7834\u53D6\u6D88"],
  ] as const)("formats cancelled %s", (orderType, direction, label) => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "PENDING_ORDER_CANCELLED",
      direction,
      volume: 0.5,
      position_id: null,
      raw: { order_type: orderType },
    }));

    expect(msg).toContain(`<b>${label}</b>`);
  });

  it.each([
    ["SL_UPDATED", "\u{1F4DD} Stop Loss Update \u9632\u5B88\u66F4\u65B0"],
    ["TP_UPDATED", "\u{1F4DD} Take Profit Update \u76EE\u6807\u66F4\u65B0"],
    ["SL_AND_TP_UPDATED", "\u{1F4DD} Stop Loss/Take Profit Update \u9632\u5B88\u548C\u76EE\u6807\u66F4\u65B0"],
  ] as const)("formats %s using the approved protection layout", (eventType, label) => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: eventType,
      direction: "SELL",
      volume: 0.5,
      open_price: 4164,
      sl: 4172,
      tp: 4148,
    }));

    expect(msg).toContain(`<b>${label}</b>`);
    expect(msg).toContain("<b>\u{1F4C9} Sell \u505A\u7A7A</b>");
    expect(msg).toContain("Entry \u5165\u573A\uFF1A4164.00");
  });

  it("should handle zero SL/TP with dash", () => {
    const payload = buildPayload({
      event_type: "POSITION_OPENED",
      sl: 0,
      tp: 0,
    });

    const msg = formatTelegramMessage(payload);

    const lines = msg.split("\n");
    const slLine = lines.find((l) => l.includes("Stop Loss \u9632\u5B88"));
    const tpLine = lines.find((l) => l.includes("Take Profit \u76EE\u6807"));
    expect(slLine).toContain("\u2014");
    expect(tpLine).toContain("\u2014");
  });

  it("should format an unclassified partial close as Partial Stop Loss", () => {
    const payload = buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      volume: 0.05,
      total_volume: 1.95,
      price: 3242.0,
      reason: "MANUAL",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("Partial Stop Loss");
    expect(msg).not.toContain("Partial Close");
    expect(msg).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A2.5%");
    expect(msg).not.toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A0.05");
  });

  it("should include pips in partial close message", () => {
    const payload = buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 3234.56,
      price: 3237.56, // +30 pips
      volume: 0.05,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("PIPS \u76C8\u5229\u70B9\uFF1A");
    expect(msg).toContain("+30.0");
  });

  it("should include pips in full close message", () => {
    const payload = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "SELL",
      open_price: 3240.0,
      price: 3235.0, // +50 pips profit for SELL
      volume: 0.1,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("PIPS \u76C8\u5229\u70B9\uFF1A");
    expect(msg).toContain("+50.0");
  });

  it("should include negative pips for losing close", () => {
    const payload = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 3240.0,
      price: 3238.0, // -20 pips loss
      volume: 0.1,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("PIPS \u76C8\u5229\u70B9\uFF1A");
    expect(msg).toContain("-20.0");
  });

  it("should format stop-loss close near entry as Stop Loss Hit, not Take Profit", () => {
    const payload = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4400,
      price: 4399.8, // near entry
      sl: 4399.8, // but stop loss stayed below entry
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("Stop Loss Hit");
    expect(msg).not.toContain("Full TP Hit");
  });

  it("should format a losing manual close away from SL as Cut Loss", () => {
    const payload = buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4166,
      sl: 4162,
      volume: 2,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload, false);

    expect(msg).toContain("Cut Loss");
    expect(msg).not.toContain("Stop Loss Hit");
    expect(msg).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100% \u5168\u90E8");
  });

  it("should format STOP_LOSS_TRIGGERED above entry as Break-Even Hit", () => {
    const payload = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4400,
      price: 4400.5,
      sl: 4400.5,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("Break-Even Hit");
    expect(msg).not.toContain("Stop Loss Hit");
  });

  it("labels a negative Break-Even fill as slippage", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4169.8,
      sl: 4170,
      symbol: "XAUUSD",
    }));

    expect(msg).toContain("Break-Even Hit");
    expect(msg).toContain(
      "PIPS \u76C8\u5229\u70B9\uFF1A-2.0 PIPS (Slippage \u6ED1\u70B9)",
    );
  });

  it("should include pips in STOP_LOSS_TRIGGERED message", () => {
    const payload = buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 3240.0,
      price: 3235.0, // -50 pips
      volume: 0.1,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("PIPS \u76C8\u5229\u70B9\uFF1A");
    expect(msg).toContain("-50.0");
  });

  it("should include pips in TAKE_PROFIT_TRIGGERED message", () => {
    const payload = buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      open_price: 3234.56,
      price: 3254.56, // +200 pips
      volume: 0.1,
      symbol: "XAUUSD",
    });

    const msg = formatTelegramMessage(payload);

    expect(msg).toContain("PIPS \u76C8\u5229\u70B9\uFF1A");
    expect(msg).toContain("+200.0");
  });

  it("shows rounded Total PIPS only on Break-Even Hit and Full TP", () => {
    const be = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4010,
      price: 4010,
      sl: 4010,
      mfe_low: 4005,
      mfe_high: 4030,
    }));
    const fullTp = formatTelegramMessage(buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      open_price: 4000,
      price: 4050,
      mfe_low: 4000,
      mfe_high: 4019.2,
    }));
    const stopLoss = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4010,
      price: 4000,
      sl: 4000,
      mfe_low: 4005,
      mfe_high: 4030,
    }));

    expect(be).toContain("Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+250 PIPS");
    expect(fullTp).toContain("Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+190 PIPS");
    expect(stopLoss).not.toContain("Total PIPS");
  });

  it("formats a protective BE update above 20 pips as TP1", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "SL_UPDATED",
      direction: "BUY",
      open_price: 4170,
      market_price: 4172.1,
      price: 4170,
      sl: 4170,
      tp: 4190,
      symbol: "XAUUSD",
    }));

    expect(msg).toContain("TP1: Stop Loss to Break-Even");
    expect(msg).not.toContain("Break-Even Set");
  });

  it("formats net-flat layered stop exits as Break-Even Hit with custom Total PIPS", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      price: 4168,
      sl: 4168,
      tp: 4190,
      mfe_low: 4164,
      mfe_high: 4180,
      raw: {
        stop_loss_layers: [
          { entry: 4171, volume: 1 },
          { entry: 4165, volume: 1 },
        ],
      },
      symbol: "XAUUSD",
    }));

    expect(msg).toContain("Break-Even Hit");
    expect(msg).not.toContain("Stop Loss Hit");
    expect(msg).toContain("1st Entry");
    expect(msg).toContain("Additional Entry");
    expect(msg).toContain(
      "PIPS \u76C8\u5229\u70B9\uFF1A-30.0 PIPS & +30.0 PIPS",
    );
    expect(msg).toContain("Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+160 PIPS");
  });

  it.each([
    [30, 0.5, "TP1", "25% \u56DB\u5206\u4E4B\u4E00"],
    [50, 0.05, "TP2", "2.5%"],
    [100, 0.01, "TP3", "0.5%"],
    [150, 1, "TP4", "50% \u4E00\u534A"],
    [200, 0.25, "TP5", "12.5% \u516B\u5206\u4E4B\u4E00"],
  ] as const)("formats %i-pip partial as %s with percentage-only disclosure", (
    pips,
    closedVolume,
    tier,
    percentage,
  ) => {
    const msg = formatTelegramMessage(
      buildPayload({
        event_type: "POSITION_PARTIALLY_CLOSED",
        direction: "BUY",
        symbol: "XAUUSD",
        open_price: 4170,
        price: 4170 + pips / 10,
        volume: closedVolume,
        total_volume: 2 - closedVolume,
      }),
      true,
      undefined,
      2,
    );

    expect(msg).toContain(`${tier}: Partial Take Profit`);
    expect(msg).toContain(`Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${percentage}`);
    expect(msg).not.toContain(`Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${closedVolume.toFixed(2)}`);
  });

  it("formats full TP without exposing actual closed lots", () => {
    const msg = formatTelegramMessage(
      buildPayload({
        event_type: "TAKE_PROFIT_TRIGGERED",
        direction: "BUY",
        open_price: 4170,
        price: 4195,
        tp: 4195,
        volume: 0.3,
        total_volume: 0.3,
      }),
      true,
      undefined,
      2,
    );

    expect(msg).toContain("Full TP Hit");
    expect(msg).toContain("Volume \u624B\u6570\uFF1A100% \u6B63\u5E38");
    expect(msg).toContain("Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A15%");
    expect(msg).not.toContain("0.30");
  });
});
