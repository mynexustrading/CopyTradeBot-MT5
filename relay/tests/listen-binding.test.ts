import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const relayRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("relay listener exposure", () => {
  it("binds the automated relay to IPv4 loopback only", () => {
    const entrypoint = readFileSync(resolve(relayRoot, "src/index.ts"), "utf8");

    expect(entrypoint).toContain('app.listen(config.port, "127.0.0.1", () => {');
  });
});
