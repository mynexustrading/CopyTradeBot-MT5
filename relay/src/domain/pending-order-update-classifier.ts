import type { TradeEventPayload } from "../types.js";

const PRICE_EPSILON = 0.00001;

export interface PendingOrderUpdateClassification {
  readonly entryChanged: boolean;
  readonly stopLossChanged: boolean;
  readonly takeProfitChanged: boolean;
  readonly hasPreviousState: boolean;
}

function changed(left: number, right: number): boolean {
  return Math.abs(left - right) >= PRICE_EPSILON;
}

export function classifyPendingOrderUpdate(
  current: TradeEventPayload,
  previous: TradeEventPayload | null,
): PendingOrderUpdateClassification {
  if (!previous) {
    return {
      entryChanged: false,
      stopLossChanged: false,
      takeProfitChanged: false,
      hasPreviousState: false,
    };
  }

  return {
    entryChanged: changed(current.price, previous.price),
    stopLossChanged: changed(current.sl, previous.sl),
    takeProfitChanged: changed(current.tp, previous.tp),
    hasPreviousState: true,
  };
}
