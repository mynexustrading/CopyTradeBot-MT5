export interface SignalStrategy {
  readonly magic: number;
  readonly label: "ICT 5M" | "ICT 15M" | "FOMO 30M";
  readonly warning?: string;
}

export const SIGNAL_STRATEGIES: readonly SignalStrategy[] = [
  { magic: 190055, label: "ICT 5M" },
  { magic: 191153, label: "ICT 15M" },
  {
    magic: 190231,
    label: "FOMO 30M",
    warning:
      "⚠️ FOMO 30M uses a wider technical Stop Loss to allow for 30-minute market volatility. Risk is managed through position sizing; trade responsibly.",
  },
];

export function resolveStrategy(magic: number): SignalStrategy | null {
  return SIGNAL_STRATEGIES.find((strategy) => strategy.magic === magic) ?? null;
}
