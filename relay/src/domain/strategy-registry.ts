export interface SignalStrategy {
  readonly magic: number;
  readonly label: "ICT 5M" | "ICT 15M" | "FOMO 30M";
  readonly warning?: string;
}

export const SIGNAL_STRATEGIES: readonly SignalStrategy[] = [
  { magic: 190055, label: "ICT 5M" },
];

export function resolveStrategy(magic: number): SignalStrategy | null {
  return SIGNAL_STRATEGIES.find((strategy) => strategy.magic === magic) ?? null;
}
