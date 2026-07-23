import { describe, it, expect } from "vitest";
import { resolveSticker } from "../src/formatters/sticker-resolver.js";
import { PERSONAL_STICKERS } from "../src/formatters/sticker-catalog.js";
import { buildPayload } from "./helpers.js";

describe("Personal signal sticker resolver", () => {
  it("uses BUY and SELL execution stickers", () => {
    expect(resolveSticker(buildPayload({ direction: "BUY" }))?.fileId)
      .toBe(PERSONAL_STICKERS.buy.fileId);
    expect(resolveSticker(buildPayload({ direction: "SELL" }))?.fileId)
      .toBe(PERSONAL_STICKERS.sell.fileId);
  });

  it("uses direction-specific add-layer stickers", () => {
    expect(resolveSticker(
      buildPayload({ direction: "BUY" }),
      { kind: "add_layer" },
    )?.fileId).toBe(PERSONAL_STICKERS.buyLayer.fileId);
    expect(resolveSticker(
      buildPayload({ direction: "SELL" }),
      { kind: "add_layer" },
    )?.fileId).toBe(PERSONAL_STICKERS.sellLayer.fileId);
  });

  it.each([
    [30, PERSONAL_STICKERS.tp1.fileId],
    [50, PERSONAL_STICKERS.tp2.fileId],
    [100, PERSONAL_STICKERS.tp3.fileId],
    [150, PERSONAL_STICKERS.tp4.fileId],
    [200, PERSONAL_STICKERS.tp5.fileId],
  ])("uses the personal TP tier at %i pips", (pips, fileId) => {
    const result = resolveSticker(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      symbol: "XAUUSD",
      open_price: 4400,
      price: 4400 + pips / 10,
    }));
    expect(result?.fileId).toBe(fileId);
  });

  it("uses sticker #23 for a partial Stop Loss", () => {
    const result = resolveSticker(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      symbol: "XAUUSD",
      open_price: 4400,
      price: 4399,
    }));
    expect(result?.fileId).toBe(PERSONAL_STICKERS.partialStopLoss.fileId);
  });

  it("leaves 240+ pip partials unmapped until TP6 is added", () => {
    const result = resolveSticker(buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      symbol: "XAUUSD",
      open_price: 4400,
      price: 4424,
    }));
    expect(result).toBeNull();
  });

  it("distinguishes full profit, cut loss, SL, and BE exits", () => {
    const base = {
      event_type: "POSITION_CLOSED" as const,
      direction: "BUY" as const,
      open_price: 4400,
      symbol: "XAUUSD",
    };
    expect(resolveSticker(buildPayload({ ...base, price: 4420 }))?.fileId)
      .toBe(PERSONAL_STICKERS.fullTp.fileId);
    expect(resolveSticker(buildPayload({ ...base, price: 4390, sl: 0 }))?.fileId)
      .toBe(PERSONAL_STICKERS.cutLoss.fileId);
    expect(resolveSticker(buildPayload({ ...base, price: 4390, sl: 4390 }))?.fileId)
      .toBe(PERSONAL_STICKERS.stopLoss.fileId);
    expect(resolveSticker(buildPayload({ ...base, price: 4400, sl: 4400 }))?.fileId)
      .toBe(PERSONAL_STICKERS.breakEven.fileId);
  });

  it("uses Break-Even sticker for net-flat layered stop exits", () => {
    const result = resolveSticker(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      symbol: "XAUUSD",
      price: 4168,
      sl: 4168,
      raw: {
        stop_loss_layers: [
          { entry: 4171, volume: 1 },
          { entry: 4165, volume: 1 },
        ],
      },
    }));
    expect(result?.fileId).toBe(PERSONAL_STICKERS.breakEven.fileId);
  });

  it("uses Move SL to BE for a protective SL update", () => {
    const result = resolveSticker(buildPayload({
      event_type: "SL_UPDATED",
      direction: "BUY",
      open_price: 4400,
      market_price: 4402,
      price: 4400,
      sl: 4400,
    }));
    expect(result?.fileId).toBe(PERSONAL_STICKERS.moveSlToBreakEven.fileId);
  });

  it("uses TP1 for a protective SL update after more than 20 pips floating", () => {
    const result = resolveSticker(buildPayload({
      event_type: "SL_UPDATED",
      direction: "BUY",
      open_price: 4400,
      market_price: 4402.1,
      price: 4400,
      sl: 4400,
    }));
    expect(result?.fileId).toBe(PERSONAL_STICKERS.tp1.fileId);
  });

  it.each([
    ["SL_UPDATED", PERSONAL_STICKERS.tpSlSet.fileId],
    ["TP_UPDATED", PERSONAL_STICKERS.tpSlSet.fileId],
    ["SL_AND_TP_UPDATED", PERSONAL_STICKERS.tpSlSet.fileId],
  ] as const)("uses TP/SL Set for %s", (eventType, fileId) => {
    const result = resolveSticker(buildPayload({
      event_type: eventType,
      direction: "BUY",
      open_price: 4400,
      price: 4400,
      sl: 4390,
      tp: 4420,
    }));
    expect(result?.fileId).toBe(fileId);
  });

  it("uses TP/SL Set for a pending protection update only", () => {
    const payload = buildPayload({
      event_type: "PENDING_ORDER_UPDATED",
      raw: { order_type: "ORDER_TYPE_BUY_LIMIT" },
    });
    expect(resolveSticker(payload, undefined, {
      entryChanged: false,
      stopLossChanged: true,
      takeProfitChanged: false,
      hasPreviousState: true,
    })?.fileId).toBe(PERSONAL_STICKERS.tpSlSet.fileId);
    expect(resolveSticker(payload, undefined, {
      entryChanged: true,
      stopLossChanged: false,
      takeProfitChanged: false,
      hasPreviousState: true,
    })?.fileId).toBe(PERSONAL_STICKERS.buyLimitEntryUpdated.fileId);
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", PERSONAL_STICKERS.buyLimitEntryUpdated.fileId],
    ["ORDER_TYPE_SELL_LIMIT", PERSONAL_STICKERS.sellLimitEntryUpdated.fileId],
    ["ORDER_TYPE_BUY_STOP", PERSONAL_STICKERS.buyStopEntryUpdated.fileId],
    ["ORDER_TYPE_SELL_STOP", PERSONAL_STICKERS.sellStopEntryUpdated.fileId],
  ])("maps entry-updated %s to its native sticker", (orderType, fileId) => {
    const result = resolveSticker(
      buildPayload({
        event_type: "PENDING_ORDER_UPDATED",
        raw: { order_type: orderType },
      }),
      undefined,
      {
        entryChanged: true,
        stopLossChanged: false,
        takeProfitChanged: false,
        hasPreviousState: true,
      },
    );
    expect(result?.fileId).toBe(fileId);
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", PERSONAL_STICKERS.buyLimit.fileId],
    ["ORDER_TYPE_BUY_STOP", PERSONAL_STICKERS.buyStop.fileId],
    ["ORDER_TYPE_SELL_LIMIT", PERSONAL_STICKERS.sellLimit.fileId],
    ["ORDER_TYPE_SELL_STOP", PERSONAL_STICKERS.sellStop.fileId],
  ])("maps %s to its native sticker", (orderType, fileId) => {
    const result = resolveSticker(buildPayload({
      event_type: "PENDING_ORDER_CREATED",
      raw: { order_type: orderType },
    }));
    expect(result?.fileId).toBe(fileId);
  });

  it.each([
    ["ORDER_TYPE_BUY_LIMIT", PERSONAL_STICKERS.buyLimitCancelled.fileId],
    ["ORDER_TYPE_BUY_STOP", PERSONAL_STICKERS.buyStopCancelled.fileId],
    ["ORDER_TYPE_SELL_LIMIT", PERSONAL_STICKERS.sellLimitCancelled.fileId],
    ["ORDER_TYPE_SELL_STOP", PERSONAL_STICKERS.sellStopCancelled.fileId],
  ])("maps cancelled %s to its native sticker", (orderType, fileId) => {
    const result = resolveSticker(buildPayload({
      event_type: "PENDING_ORDER_CANCELLED",
      raw: { order_type: orderType },
    }));
    expect(result?.fileId).toBe(fileId);
  });
});
