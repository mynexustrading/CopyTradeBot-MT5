import type { TradeEventPayload, BusinessEvent } from "../types.js";
import {
  calculatePips,
  calculateRoundedMfePips,
  formatPips,
  pipDistance,
} from "./pips.js";
import {
  isBreakEvenFromSl,
  type MarketOrderClassification,
} from "../domain/market-order-classifier.js";
import {
  classifyPersonalTpTier,
  type PersonalTpTier,
} from "../domain/personal-tp-tier.js";

// ── Event family grouping ─────────────────────────────────────────
type EventFamily =
  | "execution_open"
  | "execution_close"
  | "pending_order"
  | "sl_tp_modification"
  | "sl_tp_triggered";

const EVENT_FAMILY_MAP: Record<BusinessEvent, EventFamily> = {
  POSITION_OPENED: "execution_open",
  POSITION_INCREASED: "execution_open",
  POSITION_PARTIALLY_CLOSED: "execution_close",
  POSITION_CLOSED: "execution_close",
  SL_UPDATED: "sl_tp_modification",
  TP_UPDATED: "sl_tp_modification",
  SL_AND_TP_UPDATED: "sl_tp_modification",
  STOP_LOSS_TRIGGERED: "sl_tp_triggered",
  TAKE_PROFIT_TRIGGERED: "sl_tp_triggered",
  PENDING_ORDER_CREATED: "pending_order",
  PENDING_ORDER_UPDATED: "pending_order",
  PENDING_ORDER_CANCELLED: "pending_order",
  PENDING_ORDER_FILLED: "pending_order",
};

const BE_TOLERANCE_PIPS = 5;
const TP1_BE_MIN_FLOATING_PIPS = 20;

// ── Main formatter ────────────────────────────────────────────────
export function formatTelegramMessage(
  payload: TradeEventPayload,
  overallProfitable?: boolean | null,
  classification?: MarketOrderClassification,
  originalPositionVolume?: number | null,
): string {
  const family = EVENT_FAMILY_MAP[payload.event_type];

  let formatted: string;
  switch (family) {
    case "execution_open":
      formatted = formatExecutionOpen(payload, classification);
      break;
    case "execution_close":
      formatted = formatExecutionClose(
        payload,
        overallProfitable,
        originalPositionVolume,
      );
      break;
    case "pending_order":
      formatted = formatPendingOrder(payload);
      break;
    case "sl_tp_modification":
      formatted = formatSLTPModification(payload);
      break;
    case "sl_tp_triggered":
      formatted = formatSLTPTriggered(
        payload,
        originalPositionVolume,
      );
      break;
  }
  const branded = formatted.startsWith(RYAN_SIGNAL_HEADER)
    ? formatted
    : `${RYAN_SIGNAL_HEADER}\n\n${formatted}`;
  return `${branded}\n${signalHashtags(payload.symbol)}`;
}

// Map instrument symbols to Chinese names
const SYMBOL_CHINESE_MAP: Record<string, string> = {
  XAUUSD: "\u9EC4\u91D1\u73B0\u8D27", // 黄金现货
  BTCUSD: "\u6BD4\u7279\u5E01", // 比特币
  EURUSD: "\u6B27\u5143\u7F8E\u5143", // 欧元美元
  US100:  "\u7EB3\u65AF\u8FBE\u514B", // 纳斯达克
  NAS100: "\u7EB3\u65AF\u8FBE\u514B", // 纳斯达克
};

function formatPrice(value: number): string {
  if (value === 0) return "\u2014";
  return value.toFixed(value >= 100 ? 2 : 5);
}

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
    // MT5 server (TMGM) sends GMT+3 time labeled as UTC.
    // Convert to UTC+8: subtract 3 (to get real UTC) then add 8 = net +5 hours.
    const utc8 = new Date(d.getTime() + 5 * 60 * 60 * 1000);
    const [date, timeWithMs] = utc8.toISOString().split("T");
    const time = timeWithMs?.replace(/\.\d+Z$/, "") ?? "";
    return [
      `Time UTC+8\uFF1A${date}\uFF0C${time}`,
      `\u5317\u4EAC\u65F6\u95F4\uFF1A${utc8.getUTCFullYear()} \u5E74 ${
        utc8.getUTCMonth() + 1
      } \u6708 ${utc8.getUTCDate()} \u65E5\uFF0C${
        chineseTime(utc8.getUTCHours(), utc8.getUTCMinutes())
      }`,
    ].join("\n");
  } catch {
    return isoString;
  }
}

function chineseNumber(value: number): string {
  const digits = [
    "\u96F6", "\u4E00", "\u4E8C", "\u4E09", "\u56DB",
    "\u4E94", "\u516D", "\u4E03", "\u516B", "\u4E5D",
  ];
  if (value < 10) return digits[value] ?? String(value);
  if (value < 20) {
    return `\u5341${value % 10 === 0 ? "" : digits[value % 10]}`;
  }
  return `${digits[Math.floor(value / 10)]}\u5341${
    value % 10 === 0 ? "" : digits[value % 10]
  }`;
}

function chineseTime(hours: number, minutes: number): string {
  return `${chineseNumber(hours)}\u70B9${chineseNumber(minutes)}\u5206`;
}

// ── Family formatters ─────────────────────────────────────────────

const MARKET_DISCLAIMER =
  "\u26A0\uFE0F \u4EC5\u4F9B\u6559\u5B66\u53C2\u8003\uFF0C\u8BF7\u81EA\u884C\u627F\u62C5\u98CE\u9669 Educational purpose only. Trade at your own risk.";

const RYAN_SIGNAL_HEADER =
  "<b>\u{1F935}\u200D\u2642\uFE0F Ryan's Signal \u4FE1\u53F7</b>";

function signalHashtags(symbol: string): string {
  const baseSymbol = symbol.toUpperCase().match(/^[A-Z0-9]+/)?.[0] ?? "XAUUSD";
  return `<i>#${baseSymbol} #NexusTradingClub #ICTSMC</i>`;
}

function marketSymbolLabel(symbol: string): string {
  const chinese = SYMBOL_CHINESE_MAP[symbol.toUpperCase()] ?? symbol;
  return `\u2B50\uFE0F ${symbol} ${chinese}`;
}

function marketDirLabel(d: string | null): string {
  if (d === "BUY") return "\u{1F4C8} Buy Now \u505A\u591A";
  if (d === "SELL") return "\u{1F4C9} Sell Now \u505A\u7A7A";
  return "\u2014";
}

type EntryOrderKind =
  | "BUY_LIMIT"
  | "SELL_LIMIT"
  | "BUY_STOP"
  | "SELL_STOP";

function rawOrderType(p: TradeEventPayload): string {
  return String(p.raw?.["order_type"] ?? "");
}

function pendingOrderKind(p: TradeEventPayload): EntryOrderKind {
  const type = rawOrderType(p);
  if (type.includes("BUY_STOP")) return "BUY_STOP";
  if (type.includes("SELL_STOP")) return "SELL_STOP";
  if (type.includes("SELL_LIMIT")) return "SELL_LIMIT";
  return p.direction === "SELL" ? "SELL_LIMIT" : "BUY_LIMIT";
}

function pendingDirectionLabel(
  kind: EntryOrderKind,
  filled: boolean,
): string {
  if (filled) {
    switch (kind) {
      case "BUY_LIMIT":
        return "\u{1F4C8} Buy Limit Activated \u9650\u4EF7\u591A\u5355\u6FC0\u6D3B";
      case "SELL_LIMIT":
        return "\u{1F4C9} Sell Limit Activated \u9650\u4EF7\u7A7A\u5355\u6FC0\u6D3B";
      case "BUY_STOP":
        return "\u{1F4C8} Buy Stop Activated \u7A81\u7834\u591A\u5355\u6FC0\u6D3B";
      case "SELL_STOP":
        return "\u{1F4C9} Sell Stop Activated \u7A81\u7834\u7A7A\u5355\u6FC0\u6D3B";
    }
  }
  switch (kind) {
    case "BUY_LIMIT":
      return "\u{1F4C8} Buy Limit \u9650\u4EF7\u505A\u591A";
    case "SELL_LIMIT":
      return "\u{1F4C9} Sell Limit \u9650\u4EF7\u505A\u7A7A";
    case "BUY_STOP":
      return "\u{1F4C8} Buy Stop \u7A81\u7834\u505A\u591A";
    case "SELL_STOP":
      return "\u{1F4C9} Sell Stop \u7A81\u7834\u505A\u7A7A";
  }
}

function formatPositionSize(volume: number): string {
  const ratio = volume / 2.0;
  const near = (value: number) => Math.abs(ratio - value) < 0.0001;
  if (near(1)) return "100% \u6B63\u5E38";
  if (near(0.5)) return "50% \u4E00\u534A";
  if (near(0.25)) return "25% \u56DB\u5206\u4E4B\u4E00";
  if (near(0.75)) return "75% \u56DB\u5206\u4E4B\u4E09";
  if (near(0.125)) return "12.5% \u516B\u5206\u4E4B\u4E00";
  if (ratio > 1) {
    const multiple = Number(ratio.toFixed(2));
    return `${Number((ratio * 100).toFixed(2))}% ${multiple}\u500D\u6B63\u5E38`;
  }
  return `${Number((ratio * 100).toFixed(2))}% \u6B63\u5E38`;
}

function formatRyanEntrySignal(
  p: TradeEventPayload,
  pendingKind?: EntryOrderKind,
  filled = false,
  classification?: MarketOrderClassification,
): string {
  const slDisplay = formatPrice(p.sl);
  const tpDisplay = formatPrice(p.tp);
  const direction = classification?.kind === "add_layer"
    ? p.direction === "SELL"
      ? "\u2795\u{1F4C9} Add Sell Position \u7A7A\u5355\u52A0\u4ED3"
      : "\u2795\u{1F4C8} Add Buy Position \u591A\u5355\u52A0\u4ED3"
    : pendingKind
      ? pendingDirectionLabel(pendingKind, filled)
      : marketDirLabel(p.direction);
  return [
    RYAN_SIGNAL_HEADER,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${direction}</b>`,
    "",
    `Entry \u5165\u573A\uFF1A${formatPrice(p.price)}`,
    `Stop Loss \u9632\u5B88\uFF1A${slDisplay}`,
    `Take Profit \u76EE\u6807\uFF1A${tpDisplay}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function approvedDirectionLabel(d: string | null): string {
  if (d === "SELL") return "\u{1F4C9} Sell \u505A\u7A7A";
  return "\u{1F4C8} Buy \u505A\u591A";
}

function formatExecutionOpen(
  p: TradeEventPayload,
  classification?: MarketOrderClassification,
): string {
  return formatRyanEntrySignal(p, undefined, false, classification);
}

function formatExecutionClose(
  p: TradeEventPayload,
  overallProfitable?: boolean | null,
  originalPositionVolume?: number | null,
): string {
  const openPrice = p.open_price ?? 0;
  const rawTotalVol = p.total_volume ?? 0;
  const isPartial = p.event_type === "POSITION_PARTIALLY_CLOSED" ||
    (rawTotalVol > 0 && rawTotalVol !== p.volume);
  const totalBeforeClose = originalPositionVolume && originalPositionVolume > 0
    ? originalPositionVolume
    : isPartial
      ? rawTotalVol + p.volume
      : rawTotalVol;
  // Use overall P&L (includes previous partial closes) when available,
  // otherwise fall back to single-close P&L check
  const isProfitable = overallProfitable != null
    ? overallProfitable
    : openPrice > 0 && p.price > 0 && p.direction
      ? (p.direction === "BUY" && p.price > openPrice) ||
        (p.direction === "SELL" && p.price < openPrice)
      : null;
  if (!isPartial && isProfitable === true) {
    return formatTakeProfitHit(p, totalBeforeClose);
  }
  if (!isPartial && isProfitable === false) {
    const closedNearStop =
      p.sl > 0 && pipDistance(p.price, p.sl, p.symbol) <= 5;
    return p.event_type === "POSITION_CLOSED" && !closedNearStop
      ? formatCutLoss(p, totalBeforeClose)
      : formatStopLossHit(p, totalBeforeClose);
  }

  if (isPartial) {
    return formatPartialClose(p, isProfitable, totalBeforeClose);
  }

  return formatCutLoss(p, totalBeforeClose);
}

function formatPendingOrder(
  p: TradeEventPayload,
): string {
  if (p.event_type === "PENDING_ORDER_CREATED") {
    return formatPendingOrderCreated(p);
  }
  if (p.event_type === "PENDING_ORDER_CANCELLED") {
    return formatPendingOrderCancelled(p);
  }
  if (p.event_type === "PENDING_ORDER_UPDATED") {
    return formatPendingOrderUpdated(p);
  }
  return formatRyanEntrySignal(p, pendingOrderKind(p), true);
}

function formatPendingOrderCancelled(p: TradeEventPayload): string {
  return formatPendingOrderChange(p, "cancelled");
}

function formatPendingOrderUpdated(p: TradeEventPayload): string {
  return formatPendingOrderChange(p, "updated");
}

function pendingChangeLabel(
  kind: EntryOrderKind,
  action: "updated" | "cancelled",
): string {
  if (action === "updated") {
    switch (kind) {
      case "BUY_LIMIT":
        return "\u{1F4C8} Buy Limit Update \u591A\u5355\u9650\u4EF7\u66F4\u65B0";
      case "SELL_LIMIT":
        return "\u{1F4C9} Sell Limit Update \u7A7A\u5355\u9650\u4EF7\u66F4\u65B0";
      case "BUY_STOP":
        return "\u{1F4C8} Buy Stop Update \u591A\u5355\u7A81\u7834\u66F4\u65B0";
      case "SELL_STOP":
        return "\u{1F4C9} Sell Stop Update \u7A7A\u5355\u7A81\u7834\u66F4\u65B0";
    }
  }
  switch (kind) {
    case "BUY_LIMIT":
      return "\u274C Buy Limit Cancelled \u591A\u5355\u9650\u4EF7\u53D6\u6D88";
    case "SELL_LIMIT":
      return "\u274C Sell Limit Cancelled \u7A7A\u5355\u9650\u4EF7\u53D6\u6D88";
    case "BUY_STOP":
      return "\u274C Buy Stop Cancelled \u591A\u5355\u7A81\u7834\u53D6\u6D88";
    case "SELL_STOP":
      return "\u274C Sell Stop Cancelled \u7A7A\u5355\u7A81\u7834\u53D6\u6D88";
  }
}

function formatPendingOrderChange(
  p: TradeEventPayload,
  action: "updated" | "cancelled",
): string {
  return [
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${pendingChangeLabel(pendingOrderKind(p), action)}</b>`,
    "",
    `Entry \u5165\u573A\uFF1A${formatPrice(p.price)}`,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatPendingOrderCreated(p: TradeEventPayload): string {
  return formatRyanEntrySignal(p, pendingOrderKind(p));
}

function formatSLTPModification(
  p: TradeEventPayload,
): string {
  const entryPrice = p.open_price > 0 ? p.open_price : p.price;

  // Determine header based on event type and break-even detection
  const isBreakEven =
    (p.event_type === "SL_UPDATED" || p.event_type === "SL_AND_TP_UPDATED") &&
    p.sl > 0 && entryPrice > 0 && p.direction !== null &&
    ((p.direction === "BUY" && p.sl >= entryPrice) ||
     (p.direction === "SELL" && p.sl <= entryPrice));

  if (isBreakEven) {
    return hasTp1BreakEvenMove(p)
      ? formatTp1BreakEvenSet(p)
      : formatBreakEvenSet(p);
  }

  const modHeader = p.event_type === "SL_UPDATED"
    ? "\u{1F4DD} Stop Loss Update \u9632\u5B88\u66F4\u65B0"
    : p.event_type === "TP_UPDATED"
      ? "\u{1F4DD} Take Profit Update \u76EE\u6807\u66F4\u65B0"
      : "\u{1F4DD} Stop Loss/Take Profit Update \u9632\u5B88\u548C\u76EE\u6807\u66F4\u65B0";

  return [
    `<b>${modHeader}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    entryPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(entryPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${p.sl > 0 ? formatPrice(p.sl) : "\u2014"}`,
    `Take Profit \u76EE\u6807\uFF1A${p.tp > 0 ? formatPrice(p.tp) : "\u2014"}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatBreakEvenSet(p: TradeEventPayload): string {
  const entryPrice = p.open_price > 0 ? p.open_price : p.price;
  return [
    `<b>\u{1F6E1} Break-Even Set \u4FDD\u672C\u8BBE\u7F6E</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    entryPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(entryPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatTp1BreakEvenSet(p: TradeEventPayload): string {
  const entryPrice = p.open_price > 0 ? p.open_price : p.price;
  return [
    `<b>\u{1F4B5} TP1: Stop Loss to Break-Even \u6B62\u76C8\u4E00\uFF1A\u4FDD\u672C\u62C9\u4E0A</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    entryPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(entryPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function hasTp1BreakEvenMove(p: TradeEventPayload): boolean {
  const favorablePips = calculateBreakEvenProtectionPips(p);
  return favorablePips !== null && favorablePips > TP1_BE_MIN_FLOATING_PIPS;
}

function calculateBreakEvenProtectionPips(
  p: TradeEventPayload,
): number | null {
  const entryPrice = p.open_price > 0 ? p.open_price : p.price;
  if (entryPrice <= 0 || !p.direction) return null;
  const candidates = [
    p.market_price ?? 0,
    p.price ?? 0,
    p.direction === "BUY" ? (p.mfe_high ?? 0) : (p.mfe_low ?? 0),
  ].filter((value) => value > 0);
  if (candidates.length === 0) return null;
  const favorablePrice = p.direction === "BUY"
    ? Math.max(...candidates)
    : Math.min(...candidates);
  return calculatePips(entryPrice, favorablePrice, p.symbol, p.direction);
}

function formatBreakEvenHit(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  const openPrice = p.open_price ?? 0;
  const originalVolume = resolveOriginalVolume(p, originalPositionVolume);
  const mfeLine = formatMfeLine(p);
  const pipsValue = openPrice > 0 && p.price > 0 && p.direction
    ? formatPips(calculatePips(openPrice, p.price, p.symbol, p.direction))
    : null;

  return [
    `<b>\u{1F6E1} Break-Even Hit \u4FDD\u672C\u79BB\u573A</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    openPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl > 0 ? p.sl : p.price)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    pipsValue
      ? `PIPS \u76C8\u5229\u70B9\uFF1A${pipsValue} PIPS${
        pipsValue.startsWith("-") ? " (Slippage \u6ED1\u70B9)" : ""
      }`
      : null,
    mfeLine,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100% \u5168\u90E8`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatPartialClose(
  p: TradeEventPayload,
  isProfitable: boolean | null,
  totalBeforeClose: number,
): string {
  const openPrice = p.open_price ?? 0;
  const pips =
    openPrice > 0 && p.price > 0 && p.direction
      ? calculatePips(openPrice, p.price, p.symbol, p.direction)
      : null;
  const tier = pips === null ? null : classifyPersonalTpTier(pips);
  if (isProfitable === true && pips !== null && tier !== null) {
    return formatTieredPartialProfit(
      p,
      totalBeforeClose,
      pips,
      tier,
      p.raw?.["tp1_be_confirmed"] === true,
    );
  }
  return [
    `<b>\u274C Partial Stop Loss \u90E8\u5206\u6B62\u635F</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    openPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(totalBeforeClose)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    pips !== null ? `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS` : null,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${formatClosedPercentage(
      p.volume,
      totalBeforeClose,
    )}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatTieredPartialProfit(
  p: TradeEventPayload,
  originalVolume: number,
  pips: number,
  tier: PersonalTpTier,
  breakEvenConfirmed: boolean,
): string {
  const openPrice = p.open_price ?? 0;
  const tierHeader: Record<PersonalTpTier, string> = {
    1: breakEvenConfirmed
      ? "\u{1F4B5} TP1: Partial Take Profit, Stop Loss to Break-Even \u6B62\u76C8\u4E00\uFF1A\u90E8\u5206\u6B62\u76C8\uFF0C\u4FDD\u672C\u62C9\u4E0A"
      : "\u{1F4B5} TP1: Partial Take Profit \u6B62\u76C8\u4E00\uFF1A\u90E8\u5206\u6B62\u76C8",
    2: "\u{1F4A1} TP2: Partial Take Profit \u6B62\u76C8\u4E8C\uFF1A\u90E8\u5206\u6B62\u76C8",
    3: "\u{1F4B0} TP3: Partial Take Profit \u6B62\u76C8\u4E09\uFF1A\u90E8\u5206\u6B62\u76C8",
    4: "\u{1F48E} TP4: Partial Take Profit \u6B62\u76C8\u56DB\uFF1A\u90E8\u5206\u6B62\u76C8",
    5: "\u{1F3AF} TP5: Partial Take Profit \u6B62\u76C8\u4E94\uFF1A\u90E8\u5206\u6B62\u76C8",
  };
  return [
    `<b>${tierHeader[tier]}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}`,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS`,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${formatClosedPercentage(
      p.volume,
      originalVolume,
    )}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatClosedPercentage(
  closedVolume: number,
  originalVolume: number,
): string {
  if (originalVolume <= 0) return "\u2014";
  const percentage = (closedVolume / originalVolume) * 100;
  const display = Number(percentage.toFixed(2)).toString();
  const commonFractions: Array<[number, string]> = [
    [12.5, "\u516B\u5206\u4E4B\u4E00"],
    [25, "\u56DB\u5206\u4E4B\u4E00"],
    [50, "\u4E00\u534A"],
    [75, "\u56DB\u5206\u4E4B\u4E09"],
    [100, "\u5168\u90E8"],
  ];
  const chinese = commonFractions.find(
    ([value]) => Math.abs(percentage - value) < 0.01,
  )?.[1];
  return `${display}%${chinese ? ` ${chinese}` : ""}`;
}

function formatMfeLine(p: TradeEventPayload): string | null {
  const roundedPips = calculateRoundedMfePips(
    p.mfe_low ?? 0,
    p.mfe_high ?? 0,
    p.symbol,
  );
  return roundedPips === null
    ? null
    : `Total PIPS \u603B\u76C8\u5229\u70B9\uFF1A+${roundedPips} PIPS`;
}

function resolveOriginalVolume(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): number {
  if (originalPositionVolume && originalPositionVolume > 0) {
    return originalPositionVolume;
  }
  const totalVolume = p.total_volume ?? 0;
  return totalVolume > 0 ? totalVolume : p.volume;
}

function formatTerminalLoss(
  p: TradeEventPayload,
  title: string,
  originalPositionVolume?: number | null,
): string {
  const openPrice = p.open_price ?? 0;
  const originalVolume = resolveOriginalVolume(p, originalPositionVolume);
  const pipsValue = openPrice > 0 && p.price > 0 && p.direction
    ? formatPips(calculatePips(openPrice, p.price, p.symbol, p.direction))
    : null;

  return [
    `<b>${title}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    openPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    pipsValue ? `PIPS \u76C8\u5229\u70B9\uFF1A${pipsValue} PIPS` : null,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100% \u5168\u90E8`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatStopLossHit(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  const layers = parseStopLossLayers(p);
  if (layers.length > 1) {
    if (isCombinedBreakEvenHit(p, layers)) {
      return formatCombinedBreakEvenHit(p, layers);
    }
    return formatCombinedStopLossHit(p, layers);
  }
  return formatTerminalLoss(
    p,
    "\u274C Stop Loss Hit \u6B62\u635F\u79BB\u573A",
    originalPositionVolume,
  );
}

interface StopLossLayer {
  readonly entry: number;
  readonly volume: number;
}

function parseStopLossLayers(p: TradeEventPayload): StopLossLayer[] {
  const rawLayers = p.raw?.["stop_loss_layers"];
  if (!Array.isArray(rawLayers)) return [];
  return rawLayers.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const entry = Number((value as Record<string, unknown>)["entry"]);
    const volume = Number((value as Record<string, unknown>)["volume"]);
    return entry > 0 && volume > 0 ? [{ entry, volume }] : [];
  });
}

function formatCombinedStopLossHit(
  p: TradeEventPayload,
  layers: readonly StopLossLayer[],
): string {
  return formatCombinedLayerTerminalExit(
    p,
    layers,
    "\u274C Stop Loss Hit \u6B62\u635F\u79BB\u573A",
    false,
  );
}

function formatCombinedBreakEvenHit(
  p: TradeEventPayload,
  layers: readonly StopLossLayer[],
): string {
  return formatCombinedLayerTerminalExit(
    p,
    layers,
    "\u{1F6E1} Break-Even Hit \u4FDD\u672C\u79BB\u573A",
    true,
  );
}

function formatCombinedLayerTerminalExit(
  p: TradeEventPayload,
  layers: readonly StopLossLayer[],
  title: string,
  includeMfe: boolean,
): string {
  const layerLines = layers.flatMap((layer, index) => [
    `${index === 0 ? "1st Entry" : "Additional Entry"} \u5165\u573A\uFF1A${
      formatPrice(layer.entry)
    }`,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(layer.volume)}`,
    "",
  ]);
  const layerPips = p.direction
    ? layers.map((layer) =>
        `${formatPips(calculatePips(
          layer.entry,
          p.price,
          p.symbol,
          p.direction!,
        ))} PIPS`
      ).join(" & ")
    : null;

  return [
    `<b>${title}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    ...layerLines,
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    layerPips ? `PIPS \u76C8\u5229\u70B9\uFF1A${layerPips}` : null,
    includeMfe ? formatMfeLine(p) : null,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A100% \u5168\u90E8`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function isCombinedBreakEvenHit(
  p: TradeEventPayload,
  layers: readonly StopLossLayer[],
): boolean {
  if (!p.direction || p.price <= 0) return false;
  const totalVolume = layers.reduce((sum, layer) => sum + layer.volume, 0);
  if (totalVolume <= 0) return false;
  const weightedPips = layers.reduce((sum, layer) => {
    return sum + (
      calculatePips(layer.entry, p.price, p.symbol, p.direction!) *
      layer.volume
    );
  }, 0) / totalVolume;
  return Math.abs(weightedPips) <= BE_TOLERANCE_PIPS;
}

function formatCutLoss(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  return formatTerminalLoss(
    p,
    "\u2702\uFE0F Cut Loss \u63D0\u524D\u6B62\u635F",
    originalPositionVolume,
  );
}

function formatTakeProfitHit(
  p: TradeEventPayload,
  originalPositionVolume?: number,
): string {
  const openPrice = p.open_price ?? 0;
  const rawTotalVol = p.total_volume ?? 0;
  const originalVolume = originalPositionVolume && originalPositionVolume > 0
    ? originalPositionVolume
    : rawTotalVol > 0
      ? rawTotalVol
      : p.volume;
  const pipsValue = openPrice > 0 && p.price > 0 && p.direction
    ? formatPips(calculatePips(openPrice, p.price, p.symbol, p.direction))
    : null;

  return [
    `<b>\u{1F3C6} Full TP Hit \u5168\u90E8\u6B62\u76C8</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${approvedDirectionLabel(p.direction)}</b>`,
    "",
    openPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp > 0 ? p.tp : p.price)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    pipsValue ? `PIPS \u76C8\u5229\u70B9\uFF1A${pipsValue} PIPS` : null,
    formatMfeLine(p),
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${
      formatClosedPercentage(p.volume, originalVolume)
    }`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function formatSLTPTriggered(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  const isSL = p.event_type === "STOP_LOSS_TRIGGERED";
  const openPrice = p.open_price ?? 0;

  // Detect break-even hit from the protective stop level, not close price alone.
  const isBreakEvenHit = isSL && openPrice > 0 && p.sl > 0 && p.direction &&
    isBreakEvenFromSl({
      direction: p.direction,
      entryPrice: openPrice,
      stopLoss: p.sl,
    });

  if (isSL && !isBreakEvenHit) {
    return formatStopLossHit(p, originalPositionVolume);
  }
  if (!isSL) {
    return formatTakeProfitHit(
      p,
      originalPositionVolume ?? undefined,
    );
  }
  if (isBreakEvenHit) {
    return formatBreakEvenHit(p, originalPositionVolume);
  }

  return formatCutLoss(p, originalPositionVolume);
}
