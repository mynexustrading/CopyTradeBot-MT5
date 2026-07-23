import type { TradeEventPayload } from "../types.js";
import { calculatePips, pipDistance } from "./pips.js";
import { isBreakEvenFromSl } from "../domain/exit-classifier.js";
import { AUTOMATED_STICKERS } from "./sticker-catalog.js";

const BE_TOLERANCE_PIPS = 5;

export type StrategyClass = "continuation" | "counter_trend";

export interface StickerResult {
  readonly fileId: string;
  readonly name: string;
}

export function inferStrategyClass(
  payload: TradeEventPayload,
  entryComment?: string | null,
): StrategyClass | null {
  const context = `${entryComment ?? ""} ${payload.comment}`.toLowerCase();
  if (context.includes("counter_trend")) return "counter_trend";
  if (context.includes("continuation")) return "continuation";

  const openPrice = payload.open_price ?? 0;
  if (openPrice <= 0 || payload.price <= 0 || !payload.direction) return null;
  const pips = Math.abs(
    calculatePips(openPrice, payload.price, payload.symbol, payload.direction),
  );

  if (payload.event_type === "POSITION_PARTIALLY_CLOSED") {
    return Math.abs(pips - 50) < Math.abs(pips - 80)
      ? "counter_trend"
      : "continuation";
  }
  if (
    payload.event_type === "POSITION_CLOSED" ||
    payload.event_type === "TAKE_PROFIT_TRIGGERED"
  ) {
    return Math.abs(pips - 90) < Math.abs(pips - 300)
      ? "counter_trend"
      : "continuation";
  }
  return null;
}

export function resolveSticker(
  payload: TradeEventPayload,
  partialTakeProfitLevel?: 1 | 2,
  strategyClass?: StrategyClass | null,
): StickerResult | null {
  switch (payload.event_type) {
    case "POSITION_OPENED":
      return payload.direction === "BUY"
        ? AUTOMATED_STICKERS.buy
        : AUTOMATED_STICKERS.sell;

    case "POSITION_PARTIALLY_CLOSED":
      if (strategyClass === "counter_trend") {
        return AUTOMATED_STICKERS.counterTrendTp1;
      }
      if (!partialTakeProfitLevel) return null;
      return partialTakeProfitLevel === 2
        ? AUTOMATED_STICKERS.continuationTp2
        : AUTOMATED_STICKERS.continuationTp1;

    case "TAKE_PROFIT_TRIGGERED":
      return strategyClass === "counter_trend"
        ? AUTOMATED_STICKERS.counterTrendFullTp
        : AUTOMATED_STICKERS.continuationFullTp;

    case "POSITION_CLOSED":
      return resolvePositionClose(payload, strategyClass);

    case "STOP_LOSS_TRIGGERED":
      return resolveStopLoss(payload);
  }
}

function resolvePositionClose(
  payload: TradeEventPayload,
  strategyClass?: StrategyClass | null,
): StickerResult | null {
  const openPrice = payload.open_price ?? 0;
  if (openPrice <= 0 || payload.price <= 0 || !payload.direction) return null;

  const pips = calculatePips(
    openPrice,
    payload.price,
    payload.symbol,
    payload.direction,
  );
  const closeNearStopLoss =
    payload.sl > 0 &&
    pipDistance(payload.price, payload.sl, payload.symbol) <=
      BE_TOLERANCE_PIPS;

  if (closeNearStopLoss) {
    return isBreakEvenFromSl({
      direction: payload.direction,
      entryPrice: openPrice,
      stopLoss: payload.sl,
    })
      ? AUTOMATED_STICKERS.breakEven
      : AUTOMATED_STICKERS.stopLoss;
  }
  if (Math.abs(pips) <= BE_TOLERANCE_PIPS) {
    return AUTOMATED_STICKERS.breakEven;
  }
  if (pips > 0) {
    return strategyClass === "counter_trend"
      ? AUTOMATED_STICKERS.counterTrendFullTp
      : AUTOMATED_STICKERS.continuationFullTp;
  }
  return AUTOMATED_STICKERS.cutLoss;
}

function resolveStopLoss(payload: TradeEventPayload): StickerResult {
  const entryPrice = payload.open_price ?? 0;
  if (entryPrice > 0 && payload.sl > 0 && payload.direction) {
    return isBreakEvenFromSl({
      direction: payload.direction,
      entryPrice,
      stopLoss: payload.sl,
    })
      ? AUTOMATED_STICKERS.breakEven
      : AUTOMATED_STICKERS.stopLoss;
  }
  return AUTOMATED_STICKERS.stopLoss;
}
