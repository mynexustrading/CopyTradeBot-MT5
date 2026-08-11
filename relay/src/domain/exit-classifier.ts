export function isBreakEvenFromSl(input: {
  direction: "BUY" | "SELL";
  entryPrice: number;
  stopLoss: number;
}): boolean {
  const { direction, entryPrice, stopLoss } = input;
  if (entryPrice <= 0 || stopLoss <= 0) return false;
  return direction === "BUY"
    ? stopLoss >= entryPrice
    : stopLoss <= entryPrice;
}
