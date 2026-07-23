import type { TradeEventPayload } from "../types.js";
import { calculatePips, pipDistance } from "./pips.js";
import {
  isBreakEvenFromSl,
  type MarketOrderClassification,
} from "../domain/market-order-classifier.js";
import type { PendingOrderUpdateClassification } from
  "../domain/pending-order-update-classifier.js";
import { classifyPersonalTpTier } from "../domain/personal-tp-tier.js";
import { PERSONAL_STICKERS } from "./sticker-catalog.js";

const BE_TOLERANCE_PIPS = 5;
const TP1_BE_MIN_FLOATING_PIPS = 20;

export interface StickerResult {
  readonly fileId: string;
  readonly name: string;
}

export function resolveSticker(
  payload: TradeEventPayload,
  classification?: MarketOrderClassification,
  pendingUpdate?: PendingOrderUpdateClassification,
): StickerResult | null {
  switch (payload.event_type) {
    case "POSITION_OPENED":
    case "POSITION_INCREASED":
      return resolveOpen(payload, classification);

    case "POSITION_PARTIALLY_CLOSED":
      return resolvePartialProfit(payload);

    case "POSITION_CLOSED":
      return resolvePositionClose(payload);

    case "TAKE_PROFIT_TRIGGERED":
      return PERSONAL_STICKERS.fullTp;

    case "SL_UPDATED":
    case "SL_AND_TP_UPDATED":
      return resolveSlUpdate(payload);

    case "TP_UPDATED":
      return PERSONAL_STICKERS.tpSlSet;

    case "PENDING_ORDER_UPDATED":
      if (pendingUpdate?.stopLossChanged || pendingUpdate?.takeProfitChanged) {
        return PERSONAL_STICKERS.tpSlSet;
      }
      return pendingUpdate?.entryChanged
        ? resolvePendingEntryUpdate(payload)
        : null;

    case "STOP_LOSS_TRIGGERED":
      return resolveStopLoss(payload);

    case "PENDING_ORDER_CREATED":
    case "PENDING_ORDER_FILLED":
      return resolvePendingOrder(payload);

    case "PENDING_ORDER_CANCELLED":
      return resolvePendingCancellation(payload);

    default:
      return null;
  }
}

function resolveOpen(
  payload: TradeEventPayload,
  classification?: MarketOrderClassification,
): StickerResult {
  if (classification?.kind === "add_layer") {
    return payload.direction === "BUY"
      ? PERSONAL_STICKERS.buyLayer
      : PERSONAL_STICKERS.sellLayer;
  }
  return payload.direction === "BUY"
    ? PERSONAL_STICKERS.buy
    : PERSONAL_STICKERS.sell;
}

function resolvePartialProfit(
  payload: TradeEventPayload,
): StickerResult | null {
  const openPrice = payload.open_price ?? 0;
  if (openPrice <= 0 || payload.price <= 0 || !payload.direction) return null;
  const pips = calculatePips(
    openPrice,
    payload.price,
    payload.symbol,
    payload.direction,
  );
  if (pips <= 0) return PERSONAL_STICKERS.partialStopLoss;

  const tier = classifyPersonalTpTier(pips);
  if (tier === 1) return PERSONAL_STICKERS.tp1;
  if (tier === 2) return PERSONAL_STICKERS.tp2;
  if (tier === 3) return PERSONAL_STICKERS.tp3;
  if (tier === 4) return PERSONAL_STICKERS.tp4;
  if (tier === 5) return PERSONAL_STICKERS.tp5;
  return null;
}

function resolvePositionClose(
  payload: TradeEventPayload,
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
      ? PERSONAL_STICKERS.breakEven
      : PERSONAL_STICKERS.stopLoss;
  }
  if (Math.abs(pips) <= BE_TOLERANCE_PIPS) {
    return PERSONAL_STICKERS.breakEven;
  }
  return pips > 0
    ? PERSONAL_STICKERS.fullTp
    : PERSONAL_STICKERS.cutLoss;
}

function resolveSlUpdate(
  payload: TradeEventPayload,
): StickerResult | null {
  const entryPrice = payload.open_price > 0
    ? payload.open_price
    : payload.price;
  if (payload.sl <= 0 || entryPrice <= 0 || !payload.direction) return null;
  const isBreakEven = isBreakEvenFromSl({
    direction: payload.direction,
    entryPrice,
    stopLoss: payload.sl,
  });
  if (!isBreakEven) return PERSONAL_STICKERS.tpSlSet;

  return hasTp1BreakEvenMove(payload)
    ? PERSONAL_STICKERS.tp1
    : PERSONAL_STICKERS.moveSlToBreakEven;
}

function hasTp1BreakEvenMove(payload: TradeEventPayload): boolean {
  const entryPrice = payload.open_price > 0
    ? payload.open_price
    : payload.price;
  if (entryPrice <= 0 || !payload.direction) return false;
  const candidates = [
    payload.market_price ?? 0,
    payload.price ?? 0,
    payload.direction === "BUY"
      ? (payload.mfe_high ?? 0)
      : (payload.mfe_low ?? 0),
  ].filter((value) => value > 0);
  if (candidates.length === 0) return false;
  const favorablePrice = payload.direction === "BUY"
    ? Math.max(...candidates)
    : Math.min(...candidates);
  return calculatePips(
    entryPrice,
    favorablePrice,
    payload.symbol,
    payload.direction,
  ) > TP1_BE_MIN_FLOATING_PIPS;
}

function resolveStopLoss(payload: TradeEventPayload): StickerResult {
  if (isCombinedLayerBreakEven(payload)) {
    return PERSONAL_STICKERS.breakEven;
  }
  const entryPrice = payload.open_price ?? 0;
  if (entryPrice > 0 && payload.sl > 0 && payload.direction) {
    return isBreakEvenFromSl({
      direction: payload.direction,
      entryPrice,
      stopLoss: payload.sl,
    })
      ? PERSONAL_STICKERS.breakEven
      : PERSONAL_STICKERS.stopLoss;
  }
  return PERSONAL_STICKERS.stopLoss;
}

function isCombinedLayerBreakEven(payload: TradeEventPayload): boolean {
  if (!payload.direction || payload.price <= 0) return false;
  const rawLayers = payload.raw?.["stop_loss_layers"];
  if (!Array.isArray(rawLayers) || rawLayers.length <= 1) return false;
  const layers = rawLayers.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const entry = Number((value as Record<string, unknown>)["entry"]);
    const volume = Number((value as Record<string, unknown>)["volume"]);
    return entry > 0 && volume > 0 ? [{ entry, volume }] : [];
  });
  if (layers.length <= 1) return false;
  const totalVolume = layers.reduce((sum, layer) => sum + layer.volume, 0);
  if (totalVolume <= 0) return false;
  const weightedPips = layers.reduce((sum, layer) => {
    return sum + (
      calculatePips(
        layer.entry,
        payload.price,
        payload.symbol,
        payload.direction!,
      ) * layer.volume
    );
  }, 0) / totalVolume;
  return Math.abs(weightedPips) <= BE_TOLERANCE_PIPS;
}

function resolvePendingOrder(
  payload: TradeEventPayload,
): StickerResult | null {
  const orderType = String(payload.raw?.["order_type"] ?? "");
  if (orderType.includes("BUY_LIMIT")) return PERSONAL_STICKERS.buyLimit;
  if (orderType.includes("BUY_STOP")) return PERSONAL_STICKERS.buyStop;
  if (orderType.includes("SELL_LIMIT")) return PERSONAL_STICKERS.sellLimit;
  if (orderType.includes("SELL_STOP")) return PERSONAL_STICKERS.sellStop;
  return null;
}

function resolvePendingCancellation(
  payload: TradeEventPayload,
): StickerResult | null {
  const orderType = String(payload.raw?.["order_type"] ?? "");
  if (orderType.includes("BUY_LIMIT")) {
    return PERSONAL_STICKERS.buyLimitCancelled;
  }
  if (orderType.includes("BUY_STOP")) {
    return PERSONAL_STICKERS.buyStopCancelled;
  }
  if (orderType.includes("SELL_LIMIT")) {
    return PERSONAL_STICKERS.sellLimitCancelled;
  }
  if (orderType.includes("SELL_STOP")) {
    return PERSONAL_STICKERS.sellStopCancelled;
  }
  return null;
}

function resolvePendingEntryUpdate(
  payload: TradeEventPayload,
): StickerResult | null {
  const orderType = String(payload.raw?.["order_type"] ?? "");
  if (orderType.includes("BUY_LIMIT")) {
    return PERSONAL_STICKERS.buyLimitEntryUpdated;
  }
  if (orderType.includes("BUY_STOP")) {
    return PERSONAL_STICKERS.buyStopEntryUpdated;
  }
  if (orderType.includes("SELL_LIMIT")) {
    return PERSONAL_STICKERS.sellLimitEntryUpdated;
  }
  if (orderType.includes("SELL_STOP")) {
    return PERSONAL_STICKERS.sellStopEntryUpdated;
  }
  return null;
}
