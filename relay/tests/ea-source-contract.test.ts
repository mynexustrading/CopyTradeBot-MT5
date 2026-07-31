import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (relativePath: string): string =>
  readFileSync(resolve(repoRoot, relativePath), "utf8");

describe("MT5 notifier source contract", () => {
  it("correlates exit deals to the strategy magic on the opening deal", () => {
    const dto = read("ea/Include/TradeEventDTO.mqh");
    const normalizer = read("ea/Include/EventNormalizer.mqh");
    const logger = read("ea/Include/Logger.mqh");
    const expert = read("ea/Experts/Nexus_Vantage_Signal_Relay.mq5");

    expect(dto).toContain("long     raw_magic;");
    expect(dto).toContain("long     opening_magic;");
    expect(normalizer).toContain("ResolveOpeningStrategyMagic");
    expect(normalizer).toContain("HistorySelectByPosition");
    expect(logger).toContain("LogRejectedExecution");
    expect(expert).toContain("candidate.opening_magic");
    expect(expert).toContain("candidate.magic = candidate.opening_magic");
  });
});
