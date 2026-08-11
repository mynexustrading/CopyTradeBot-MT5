import { describe, it, expect } from "vitest";
import { resolveSticker } from "../src/formatters/sticker-resolver.js";
import { AUTOMATED_STICKERS } from "../src/formatters/sticker-catalog.js";
import { buildPayload } from "./helpers.js";

describe("Automated signal sticker resolver", () => {
  it("uses BUY and SELL entry stickers", () => {
    expect(resolveSticker(buildPayload({ direction: "BUY" }))?.fileId)
      .toBe(AUTOMATED_STICKERS.buy.fileId);
    expect(resolveSticker(buildPayload({ direction: "SELL" }))?.fileId)
      .toBe(AUTOMATED_STICKERS.sell.fileId);
  });

  it("uses close sequence for TP1 and TP2 partial stickers", () => {
    const partial = buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4178,
    });

    expect(resolveSticker(partial, 1, "continuation")?.fileId)
      .toBe(AUTOMATED_STICKERS.continuationTp1.fileId);
    expect(resolveSticker(partial, 2, "continuation")?.fileId)
      .toBe(AUTOMATED_STICKERS.continuationTp2.fileId);
  });

  it("does not assign a partial tier from pip distance", () => {
    const partial = buildPayload({
      event_type: "POSITION_PARTIALLY_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4200,
    });

    expect(resolveSticker(partial)).toBeNull();
  });

  it("uses Full TP for the profitable final close", () => {
    const result = resolveSticker(buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4200,
    }));

    expect(result?.fileId).toBe(
      AUTOMATED_STICKERS.continuationFullTp.fileId,
    );
  });

  it("uses SL Hit for a losing final close", () => {
    const result = resolveSticker(buildPayload({
      event_type: "POSITION_CLOSED",
      direction: "BUY",
      open_price: 4170,
      price: 4160,
      sl: 4160,
    }));

    expect(result?.fileId).toBe(AUTOMATED_STICKERS.stopLoss.fileId);
  });

  it("distinguishes break-even and losing stop exits", () => {
    const breakEven = resolveSticker(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4170,
      sl: 4170,
    }));
    const loss = resolveSticker(buildPayload({
      event_type: "STOP_LOSS_TRIGGERED",
      direction: "BUY",
      open_price: 4170,
      price: 4160,
      sl: 4160,
    }));

    expect(breakEven?.fileId).toBe(AUTOMATED_STICKERS.breakEven.fileId);
    expect(loss?.fileId).toBe(AUTOMATED_STICKERS.stopLoss.fileId);
  });
});
