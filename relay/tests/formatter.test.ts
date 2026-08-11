import { describe, expect, it } from "vitest";
import { formatTelegramMessage } from "../src/formatters/telegram-formatter.js";
import { buildPayload } from "./helpers.js";

describe("Telegram Formatter", () => {
  it("formats a BUY entry in the approved ICT EA style", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_OPENED",
      symbol: "XAUUSD",
      direction: "BUY",
      volume: 0.05,
      price: 4170,
      sl: 4162,
      tp: 4200.25,
      occurred_at: "2026-07-06T03:35:43.000Z",
    }));

    expect(msg).toContain("<b>🤖 ICT EA Signal 信号</b>");
    expect(msg).toContain("<b>⭐️ XAUUSD 黄金现货</b>");
    expect(msg).toContain("<b>📈 Buy Now 做多</b>");
    expect(msg).toContain("Entry 入场：4170.00");
    expect(msg).toContain("Stop Loss 防守：4162.00");
    expect(msg).toContain("Take Profit 目标：4200.25");
    expect(msg).toContain("Volume 手数：100% 正常");
    expect(msg).not.toContain("0.05");
    expect(msg).not.toContain("Position");
    expect(msg).toContain("Time UTC+8：2026-07-06，08:35:43");
    expect(msg).toContain("北京时间：2026 年 7 月 6 日，八点三十五分");
    expect(msg).toMatch(/<i>#XAUUSD #NexusTradingClub #ICTSMC<\/i>$/);
  });

  it("adds the ICT 5M source label to a signal", () => {
    const msg = formatTelegramMessage(
      buildPayload({ event_type: "POSITION_OPENED", magic: 190055 }),
      undefined,
      undefined,
      undefined,
      undefined,
      { magic: 190055, label: "ICT 5M" },
    );

    expect(msg).toContain("(ICT 5M)");
  });

  it("adds the FOMO 30M label and wider-stop warning before the disclaimer", () => {
    const msg = formatTelegramMessage(
      buildPayload({ event_type: "POSITION_OPENED", magic: 190231 }),
      undefined,
      undefined,
      undefined,
      undefined,
      {
        magic: 190231,
        label: "FOMO 30M",
        warning: "⚠️ FOMO 30M uses a wider technical Stop Loss to allow for 30-minute market volatility. Risk is managed through position sizing; trade responsibly.",
      } as never,
    );

    expect(msg).toContain("(FOMO 30M)");
    expect(msg).toContain("⚠️ FOMO 30M uses a wider technical Stop Loss");
    expect(msg.indexOf("wider technical Stop Loss")).toBeLessThan(
      msg.indexOf("Educational purpose only"),
    );
  });

  it("formats a SELL entry and dynamic symbol hashtag", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_OPENED",
      symbol: "BTCUSD",
      direction: "SELL",
      volume: 0.05,
    }));
    expect(msg).toContain("<b>📉 Sell Now 做空</b>");
    expect(msg).toMatch(/<i>#BTCUSD #NexusTradingClub #ICTSMC<\/i>$/);
  });

  it("uses dashes for unset stop loss and take profit", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_OPENED",
      sl: 0,
      tp: 0,
    }));
    expect(msg).toContain("Stop Loss 防守：—");
    expect(msg).toContain("Take Profit 目标：—");
  });

  it("formats continuation TP1 using actual closed percentage", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4178,
      sl: 4170,
      tp: 4200,
      volume: 0.02,
      total_volume: 0.03,
      symbol: "XAUUSD",
    }), true, 1, "continuation", 0.05);
    expect(msg).toContain("Continuation TP1: Partial Take Profit");
    expect(msg).toContain("PIPS 盈利点：+80.0 PIPS");
    expect(msg).toContain("Closed Volume 平仓手数：40% 五分之二");
  });

  it("formats continuation TP2", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4185,
      volume: 0.01,
      total_volume: 0.02,
    }), true, 2, "continuation", 0.05);
    expect(msg).toContain("Continuation TP2: Partial Take Profit");
    expect(msg).toContain("Closed Volume 平仓手数：20% 五分之一");
  });

  it("formats counter-trend TP1", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "SELL",
      open_price: 4170,
      price: 4162,
      volume: 0.02,
      total_volume: 0.03,
    }), true, 1, "counter_trend", 0.05);
    expect(msg).toContain(
      "Counter-Trend TP1: Partial Take Profit, Stop Loss to Break-Even",
    );
    expect(msg).toContain("Stop Loss 防守：4170.00");
    expect(msg).toContain("Closed Volume 平仓手数：40% 五分之二");
  });

  it("formats continuation TP3 full exit", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      sl: 4162,
      price: 4200,
      tp: 4200,
      volume: 0.02,
    }), true, undefined, "continuation", 0.05);
    expect(msg).toContain("Continuation TP3: Full TP Hit");
    expect(msg).toContain("Stop Loss 防守：4162.00");
    expect(msg).toContain("Take Profit 目标：4200.00");
    expect(msg).toContain("Closed Volume 平仓手数：40% 五分之二");
  });

  it("formats counter-trend TP2 full exit", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "TAKE_PROFIT_TRIGGERED",
      direction: "SELL",
      open_price: 4170,
      price: 4150,
      tp: 4150,
    }), true, undefined, "counter_trend", 0.05);
    expect(msg).toContain("Counter-Trend TP2: Full TP Hit");
  });

  it("formats break-even hit and negative slippage", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4169.8,
      sl: 4170,
      tp: 4200,
      volume: 0.05,
    }), false, undefined, null, 0.05);
    expect(msg).toContain("Break-Even Hit 保本离场");
    expect(msg).toContain("Stop Loss 防守：4170.00");
    expect(msg).toContain("Take Profit 目标：4200.00");
    expect(msg).toContain("-2.0 PIPS (Slippage 滑点)");
  });

  it("formats stop loss hit", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4162,
      sl: 4162,
      tp: 4200,
    }), false, undefined, null, 0.05);
    expect(msg).toContain("Stop Loss Hit 止损离场");
    expect(msg).toContain("Stop Loss 防守：4162.00");
    expect(msg).toContain("Take Profit 目标：4200.00");
    expect(msg).toContain("-80.0 PIPS");
  });

  it("formats manual losing close as cut loss", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4166,
      sl: 4162,
      tp: 4200,
    }), false, undefined, null, 0.05);
    expect(msg).toContain("Cut Loss 提前止损");
    expect(msg).toContain("Stop Loss 防守：4162.00");
    expect(msg).toContain("Take Profit 目标：4200.00");
    expect(msg).not.toContain("Position Closed");
  });

  it("formats a partial losing close as partial stop loss", () => {
    const msg = formatTelegramMessage(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4168,
      volume: 0.01,
      total_volume: 0.04,
    }), false, undefined, null, 0.05);
    expect(msg).toContain("Partial Stop Loss 部分止损");
    expect(msg).toContain("Closed Volume 平仓手数：20% 五分之一");
  });
});
