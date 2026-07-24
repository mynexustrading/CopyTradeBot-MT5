import { describe, expect, it } from "vitest";
import { resolveStrategy } from "../src/domain/strategy-registry.js";
import { formatTelegramMessage } from "../src/formatters/telegram-formatter.js";
import { buildDiscordPayload } from "../src/services/discord.js";
import { buildPayload } from "./helpers.js";

describe("Discord signal formatting", () => {
  it("carries the FOMO 30M label and wider-stop warning into the embed", () => {
    const message = formatTelegramMessage(
      buildPayload({ event_type: "POSITION_OPENED", magic: 190231 }),
      undefined,
      undefined,
      undefined,
      undefined,
      resolveStrategy(190231),
    );
    const embed = buildDiscordPayload(message).embeds?.[0];

    expect(embed?.author?.name).toContain("(FOMO 30M)");
    expect(
      embed?.fields.some((field) =>
        field.value.includes("wider technical Stop Loss"),
      ),
    ).toBe(true);
  });
});
