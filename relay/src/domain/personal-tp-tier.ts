export type PersonalTpTier = 1 | 2 | 3 | 4 | 5;

export function classifyPersonalTpTier(
  pips: number,
): PersonalTpTier | null {
  if (pips > 20 && pips < 40) return 1;
  if (pips >= 40 && pips < 90) return 2;
  if (pips >= 90 && pips < 140) return 3;
  if (pips >= 140 && pips < 190) return 4;
  if (pips >= 190 && pips < 240) return 5;
  return null;
}
