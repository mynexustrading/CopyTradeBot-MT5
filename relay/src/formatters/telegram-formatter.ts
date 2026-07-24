import type { TradeEventPayload } from "../types.js";
import type { StrategyClass } from "./sticker-resolver.js";
import { calculatePips, formatPips, pipDistance } from "./pips.js";
import { isBreakEvenFromSl } from "../domain/exit-classifier.js";
import type { SignalStrategy } from "../domain/strategy-registry.js";

const MARKET_DISCLAIMER =
  "\u26A0\uFE0F \u4EC5\u4F9B\u6559\u5B66\u53C2\u8003\uFF0C\u8BF7\u81EA\u884C\u627F\u62C5\u98CE\u9669 Educational purpose only. Trade at your own risk.";
const ICT_SIGNAL_HEADER = "\u{1F916} ICT EA Signal \u4FE1\u53F7";
const NORMAL_AUTOMATED_VOLUME = 0.05;
const BE_TOLERANCE_PIPS = 5;

const SYMBOL_CHINESE_MAP: Record<string, string> = {
  XAUUSD: "\u9EC4\u91D1\u73B0\u8D27",
  BTCUSD: "\u6BD4\u7279\u5E01",
  EURUSD: "\u6B27\u5143\u7F8E\u5143",
  US100: "\u7EB3\u65AF\u8FBE\u514B",
  NAS100: "\u7EB3\u65AF\u8FBE\u514B",
};

export function formatTelegramMessage(
  payload: TradeEventPayload,
  overallProfitable?: boolean | null,
  partialTakeProfitLevel?: 1 | 2,
  strategyClass?: StrategyClass | null,
  originalPositionVolume?: number | null,
  signalStrategy?: SignalStrategy | null,
): string {
  let formatted: string;
  switch (payload.event_type) {
    case "POSITION_OPENED":
      formatted = formatEntry(payload);
      break;
    case "POSITION_PARTIALLY_CLOSED":
      formatted = formatPartialClose(
        payload,
        overallProfitable,
        partialTakeProfitLevel,
        strategyClass,
        originalPositionVolume,
      );
      break;
    case "POSITION_CLOSED":
      formatted = formatPositionClose(
        payload,
        overallProfitable,
        strategyClass,
        originalPositionVolume,
      );
      break;
    case "STOP_LOSS_TRIGGERED":
      formatted = isBreakEvenHit(payload)
        ? formatBreakEvenHit(payload, originalPositionVolume)
        : formatStopLossHit(payload, originalPositionVolume);
      break;
    case "TAKE_PROFIT_TRIGGERED":
      formatted = formatFullTakeProfit(
        payload,
        strategyClass,
        originalPositionVolume,
      );
      break;
  }
  const strategyWarning = signalStrategy?.warning;
  const formattedWithStrategyWarning = strategyWarning
    ? formatted.replace(
      `<i>${MARKET_DISCLAIMER}</i>`,
      `<i>${strategyWarning}</i>\n\n<i>${MARKET_DISCLAIMER}</i>`,
    )
    : formatted;
  const strategyLabel = signalStrategy ? ` (${signalStrategy.label})` : "";
  return `<b>${ICT_SIGNAL_HEADER}${strategyLabel}</b>\n\n${formattedWithStrategyWarning}\n${signalHashtags(payload.symbol)}`;
}

function formatEntry(p: TradeEventPayload): string {
  return [
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${marketDirectionLabel(p.direction)}</b>`,
    "",
    `Entry \u5165\u573A\uFF1A${formatPrice(p.price)}`,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(p.volume)}`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ].join("\n");
}

function formatPartialClose(
  p: TradeEventPayload,
  overallProfitable?: boolean | null,
  level?: 1 | 2,
  strategyClass?: StrategyClass | null,
  originalPositionVolume?: number | null,
): string {
  const openPrice = p.open_price ?? 0;
  const profitable = overallProfitable != null
    ? overallProfitable
    : calculateTradePips(p) > 0;
  const originalVolume = resolveOriginalVolume(p, originalPositionVolume, true);

  if (!profitable) {
    return formatManagedExit(
      p,
      "\u274C Partial Stop Loss \u90E8\u5206\u6B62\u635F",
      originalVolume,
      false,
    );
  }

  const title = partialTitle(strategyClass, level);
  const pips = openPrice > 0 ? calculateTradePips(p) : null;
  const stopLoss =
    strategyClass === "counter_trend" && level === 1 && openPrice > 0
      ? openPrice
      : p.sl;
  return [
    `<b>${title}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${shortDirectionLabel(p.direction)}</b>`,
    "",
    openPrice > 0 ? `Entry \u5165\u573A\uFF1A${formatPrice(openPrice)}` : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(stopLoss)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    pips !== null ? `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS` : null,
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

function formatPositionClose(
  p: TradeEventPayload,
  overallProfitable?: boolean | null,
  strategyClass?: StrategyClass | null,
  originalPositionVolume?: number | null,
): string {
  const pips = calculateTradePips(p);
  const profitable = overallProfitable != null
    ? overallProfitable
    : pips > 0;
  if (profitable) {
    return formatFullTakeProfit(p, strategyClass, originalPositionVolume);
  }
  const closeNearStop =
    p.sl > 0 && pipDistance(p.price, p.sl, p.symbol) <= BE_TOLERANCE_PIPS;
  return closeNearStop
    ? formatStopLossHit(p, originalPositionVolume)
    : formatCutLoss(p, originalPositionVolume);
}

function formatBreakEvenHit(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  const originalVolume = resolveOriginalVolume(p, originalPositionVolume);
  const pips = calculateTradePips(p);
  return [
    `<b>\u{1F6E1} Break-Even Hit \u4FDD\u672C\u79BB\u573A</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${shortDirectionLabel(p.direction)}</b>`,
    "",
    p.open_price > 0
      ? `Entry \u5165\u573A\uFF1A${formatPrice(p.open_price)}`
      : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl > 0 ? p.sl : p.price)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    p.open_price > 0
      ? `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS${
        pips < 0 ? " (Slippage \u6ED1\u70B9)" : ""
      }`
      : null,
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
  return formatManagedExit(
    p,
    "\u274C Stop Loss Hit \u6B62\u635F\u79BB\u573A",
    resolveOriginalVolume(p, originalPositionVolume),
    true,
  );
}

function formatCutLoss(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
): string {
  return formatManagedExit(
    p,
    "\u2702\uFE0F Cut Loss \u63D0\u524D\u6B62\u635F",
    resolveOriginalVolume(p, originalPositionVolume),
    true,
  );
}

function formatFullTakeProfit(
  p: TradeEventPayload,
  strategyClass?: StrategyClass | null,
  originalPositionVolume?: number | null,
): string {
  const title = fullTakeProfitTitle(strategyClass);
  const originalVolume = resolveOriginalVolume(p, originalPositionVolume);
  const pips = calculateTradePips(p);
  return [
    `<b>${title}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${shortDirectionLabel(p.direction)}</b>`,
    "",
    p.open_price > 0
      ? `Entry \u5165\u573A\uFF1A${formatPrice(p.open_price)}`
      : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp > 0 ? p.tp : p.price)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    p.open_price > 0
      ? `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS`
      : null,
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

function formatManagedExit(
  p: TradeEventPayload,
  title: string,
  originalVolume: number,
  fullClose: boolean,
): string {
  const pips = calculateTradePips(p);
  return [
    `<b>${title}</b>`,
    "",
    `<b>${marketSymbolLabel(p.symbol)}</b>`,
    `<b>${shortDirectionLabel(p.direction)}</b>`,
    "",
    p.open_price > 0
      ? `Entry \u5165\u573A\uFF1A${formatPrice(p.open_price)}`
      : null,
    `Stop Loss \u9632\u5B88\uFF1A${formatPrice(p.sl)}`,
    `Take Profit \u76EE\u6807\uFF1A${formatPrice(p.tp)}`,
    `Volume \u624B\u6570\uFF1A${formatPositionSize(originalVolume)}`,
    "",
    `Closed Price \u5E73\u4ED3\u4EF7\uFF1A${formatPrice(p.price)}`,
    p.open_price > 0
      ? `PIPS \u76C8\u5229\u70B9\uFF1A${formatPips(pips)} PIPS`
      : null,
    `Closed Volume \u5E73\u4ED3\u624B\u6570\uFF1A${
      fullClose
        ? "100% \u5168\u90E8"
        : formatClosedPercentage(p.volume, originalVolume)
    }`,
    "",
    formatTime(p.occurred_at),
    "",
    `<i>${MARKET_DISCLAIMER}</i>`,
  ]
    .filter((line): line is string => line !== null)
    .join("\n");
}

function partialTitle(
  strategyClass?: StrategyClass | null,
  level?: 1 | 2,
): string {
  const tier = level ?? 1;
  if (strategyClass === "counter_trend") {
    if (tier === 1) {
      return "\u{1F4B5} Counter-Trend TP1: Partial Take Profit, Stop Loss to Break-Even \u9006\u52BF\u5355\u6B62\u76C8\u4E00\uFF1A\u90E8\u5206\u6B62\u76C8\uFF0C\u4FDD\u672C\u62C9\u4E0A";
    }
    return `\u{1F4B0} Counter-Trend TP${tier}: Partial Take Profit \u9006\u52BF\u5355\u6B62\u76C8${
      chineseTier(tier)
    }\uFF1A\u90E8\u5206\u6B62\u76C8`;
  }
  return `${
    tier === 2 ? "\u{1F48E}" : "\u{1F4B0}"
  } Continuation TP${tier}: Partial Take Profit \u5EF6\u7EED\u5355\u6B62\u76C8${
    chineseTier(tier)
  }\uFF1A\u90E8\u5206\u6B62\u76C8`;
}

function fullTakeProfitTitle(strategyClass?: StrategyClass | null): string {
  if (strategyClass === "counter_trend") {
    return "\u{1F3C6} Counter-Trend TP2: Full TP Hit \u9006\u52BF\u5355\u6B62\u76C8\u4E8C\uFF1A\u5168\u90E8\u6B62\u76C8";
  }
  if (strategyClass === "continuation") {
    return "\u{1F3C6} Continuation TP3: Full TP Hit \u5EF6\u7EED\u5355\u6B62\u76C8\u4E09\uFF1A\u5168\u90E8\u6B62\u76C8";
  }
  return "\u{1F3C6} Full TP Hit \u5168\u90E8\u6B62\u76C8";
}

function chineseTier(tier: number): string {
  return tier === 2 ? "\u4E8C" : "\u4E00";
}

function resolveOriginalVolume(
  p: TradeEventPayload,
  originalPositionVolume?: number | null,
  partial = false,
): number {
  if (originalPositionVolume && originalPositionVolume > 0) {
    return originalPositionVolume;
  }
  const remaining = p.total_volume ?? 0;
  if (partial && remaining > 0) return remaining + p.volume;
  return remaining > 0 ? remaining : p.volume;
}

function formatPositionSize(volume: number): string {
  const percentage = (volume / NORMAL_AUTOMATED_VOLUME) * 100;
  const display = Number(percentage.toFixed(2)).toString();
  if (Math.abs(percentage - 100) < 0.01) return "100% \u6B63\u5E38";
  if (Math.abs(percentage - 50) < 0.01) return "50% \u4E00\u534A";
  if (Math.abs(percentage - 25) < 0.01) return "25% \u56DB\u5206\u4E4B\u4E00";
  return `${display}% \u6B63\u5E38`;
}

function formatClosedPercentage(
  closedVolume: number,
  originalVolume: number,
): string {
  if (originalVolume <= 0) return "\u2014";
  const percentage = (closedVolume / originalVolume) * 100;
  const display = Number(percentage.toFixed(2)).toString();
  const commonFractions: Array<[number, string]> = [
    [20, "\u4E94\u5206\u4E4B\u4E00"],
    [25, "\u56DB\u5206\u4E4B\u4E00"],
    [40, "\u4E94\u5206\u4E4B\u4E8C"],
    [50, "\u4E00\u534A"],
    [100, "\u5168\u90E8"],
  ];
  const chinese = commonFractions.find(
    ([value]) => Math.abs(percentage - value) < 0.01,
  )?.[1];
  return `${display}%${chinese ? ` ${chinese}` : ""}`;
}

function calculateTradePips(p: TradeEventPayload): number {
  if (p.open_price <= 0 || p.price <= 0 || !p.direction) return 0;
  return calculatePips(
    p.open_price,
    p.price,
    p.symbol,
    p.direction,
  );
}

function isBreakEvenHit(p: TradeEventPayload): boolean {
  return p.open_price > 0 && p.sl > 0 && p.direction !== null &&
    isBreakEvenFromSl({
      direction: p.direction,
      entryPrice: p.open_price,
      stopLoss: p.sl,
    });
}

function marketSymbolLabel(symbol: string): string {
  const upper = symbol.toUpperCase();
  const chinese = SYMBOL_CHINESE_MAP[upper] ?? symbol;
  return `\u2B50\uFE0F ${symbol} ${chinese}`;
}

function marketDirectionLabel(direction: string | null): string {
  return direction === "SELL"
    ? "\u{1F4C9} Sell Now \u505A\u7A7A"
    : "\u{1F4C8} Buy Now \u505A\u591A";
}

function shortDirectionLabel(direction: string | null): string {
  return direction === "SELL"
    ? "\u{1F4C9} Sell \u505A\u7A7A"
    : "\u{1F4C8} Buy \u505A\u591A";
}

function signalHashtags(symbol: string): string {
  const baseSymbol = symbol.toUpperCase().match(/^[A-Z0-9]+/)?.[0] ?? "XAUUSD";
  return `<i>#${baseSymbol} #NexusTradingClub #ICTSMC</i>`;
}

function formatPrice(value: number): string {
  if (value === 0) return "\u2014";
  return value.toFixed(value >= 100 ? 2 : 5);
}

function formatTime(isoString: string): string {
  try {
    const d = new Date(isoString);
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
