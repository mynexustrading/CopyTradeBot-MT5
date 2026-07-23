export class DiscordService {
  constructor(private readonly webhookUrl: string) {}

  async sendMessage(text: string): Promise<string> {
    const payload = buildDiscordPayload(text);
    const response = await fetch(`${this.webhookUrl}?wait=true`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`Discord webhook failed (${response.status})`);
    const body = await response.json() as { id: string };
    return body.id;
  }

  async editMessage(messageId: string, text: string): Promise<void> {
    const payload = buildDiscordPayload(text);
    const response = await fetch(`${this.webhookUrl}/messages/${messageId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`Discord webhook edit failed (${response.status})`);
  }
}

interface DiscordPayload {
  readonly content?: string;
  readonly embeds?: readonly DiscordEmbed[];
  readonly allowed_mentions: { readonly parse: readonly string[] };
}

interface DiscordEmbed {
  readonly color: number;
  readonly author?: { readonly name: string };
  readonly title: string;
  readonly description?: string;
  readonly fields: readonly DiscordEmbedField[];
  readonly footer?: { readonly text: string };
}

interface DiscordEmbedField {
  readonly name: string;
  readonly value: string;
  readonly inline?: boolean;
}

export function buildDiscordPayload(text: string): DiscordPayload {
  const plainLines = discordMarkdown(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const signalLines = plainLines.filter((line) => !line.startsWith("#"));
  const warning = plainLines.find((line) => line.startsWith("⚠️"));
  const brand = signalLines.find((line) => line.includes("Signal 信号"));
  const symbolLine = signalLines.find((line) => line.includes("⭐️"));
  const actionLine = signalLines.find((line) =>
    line !== brand &&
    line !== symbolLine &&
    !line.startsWith("⚠️") &&
    !line.startsWith("#") &&
    !isDataLine(line),
  );

  const fields = toDiscordFields(signalLines, warning);
  const title = formatEmbedTitle(symbolLine, actionLine);

  return {
    allowed_mentions: { parse: [] },
    embeds: [
      {
        color: resolveEmbedColor(signalLines, actionLine),
        author: brand ? { name: brand } : undefined,
        title,
        fields,
      },
    ],
  };
}

export function discordMarkdown(text: string): string {
  return text
    .replace(/<b>(.*?)<\/b>/gs, "**$1**")
    .replace(/<i>(.*?)<\/i>/gs, "*$1*")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*/g, "")
    .replace(/\*/g, "")
    .slice(0, 2000);
}

function toDiscordFields(lines: readonly string[], warning?: string): DiscordEmbedField[] {
  const fields: DiscordEmbedField[] = [];
  const pipsFields: DiscordEmbedField[] = [];
  const dataLines = lines.filter((line) => isDataLine(line));
  let utcTime: string | undefined;
  let beijingTime: string | undefined;

  for (const line of dataLines) {
    const parsed = parseDataLine(line);
    if (!parsed) continue;

    if (parsed.name === "Time UTC+8") {
      utcTime = parsed.value;
      continue;
    }

    if (parsed.name === "北京时间") {
      beijingTime = parsed.value;
      continue;
    }

    const field = {
      name: parsed.name,
      value: formatFieldValue(parsed.name, parsed.value),
      inline: shouldInlineField(parsed.name),
    };

    if (isPipsField(parsed.name)) {
      pipsFields.push(field);
      continue;
    }

    fields.push(field);
  }

  fields.push(...pipsFields);

  if (utcTime || beijingTime) {
    fields.push({
      name: "Time UTC+8 北京时间",
      value: [utcTime, beijingTime].filter(Boolean).join("｜"),
      inline: false,
    });
  }

  if (warning) {
    fields.push({
      name: "\u200B",
      value: `*${warning}*`,
      inline: false,
    });
  }

  return fields.length > 0
    ? fields.slice(0, 25)
    : [{ name: "Signal", value: lines.join("\n").slice(0, 1024), inline: false }];
}

function isDataLine(line: string): boolean {
  return line.includes("：") && !line.startsWith("⚠️");
}

function parseDataLine(line: string): { name: string; value: string } | null {
  const separatorIndex = line.indexOf("：");
  if (separatorIndex <= 0) return null;
  return {
    name: line.slice(0, separatorIndex).trim(),
    value: line.slice(separatorIndex + 1).trim(),
  };
}

function shouldInlineField(name: string): boolean {
  return [
    "Entry 入场",
    "1st Entry 入场",
    "Additional Entry 入场",
    "Stop Loss 防守",
    "Take Profit 目标",
    "Volume 手数",
    "Closed Price 平仓价",
    "Closed Volume 平仓手数",
  ].some((prefix) => name.startsWith(prefix)) && ![
    "Time UTC+8",
    "北京时间",
  ].some((prefix) => name.startsWith(prefix));
}

function isPipsField(name: string): boolean {
  return name.startsWith("PIPS 盈利点") || name.startsWith("Total PIPS 总盈利点");
}

function formatEmbedTitle(symbolLine?: string, actionLine?: string): string {
  const symbol = formatSymbolTitle(symbolLine);
  if (actionLine) return `${symbol}：${formatActionTitle(actionLine)}`;
  return symbol;
}

function stripLeadingEmoji(value: string): string {
  return value.replace(/^[^\p{L}\p{N}]+/u, "").trim();
}

function formatSymbolTitle(symbolLine?: string): string {
  if (!symbolLine) return "Nexus Signal";
  return stripLeadingEmoji(symbolLine).trim();
}

function formatActionTitle(actionLine: string): string {
  const emoji = actionLine.match(/^[^\p{L}\p{N}]+/u)?.[0].trim();
  const body = stripLeadingEmoji(actionLine);
  const reordered = reorderKnownAction(body);
  if (emoji && shouldMoveEmojiToEnd(reordered)) return `${reordered} ${emoji}`;
  if (emoji && !reordered.startsWith(emoji)) return `${emoji} ${reordered}`;
  return reordered;
}

function shouldMoveEmojiToEnd(value: string): boolean {
  return /^(Add\s+)?(Buy|Sell)\b/i.test(value);
}

function reorderKnownAction(value: string): string {
  const knownActions = [
    "Add Buy Position",
    "Add Sell Position",
    "Buy Limit Activated",
    "Sell Limit Activated",
    "Buy Stop Activated",
    "Sell Stop Activated",
    "Buy Limit Update",
    "Sell Limit Update",
    "Buy Stop Update",
    "Sell Stop Update",
    "Buy Limit Cancelled",
    "Sell Limit Cancelled",
    "Buy Stop Cancelled",
    "Sell Stop Cancelled",
    "Buy Now",
    "Sell Now",
  ];

  for (const action of knownActions) {
    const index = value.toLowerCase().indexOf(action.toLowerCase());
    if (index <= 0) continue;
    const chinese = value.slice(0, index).trim();
    const tail = value.slice(index + action.length).trim();
    return [action, chinese, tail].filter(Boolean).join(" ");
  }

  return value;
}

function formatFieldValue(name: string, value: string): string {
  const display = value || "—";
  if (name.startsWith("PIPS 盈利点") || name.startsWith("Total PIPS 总盈利点")) {
    return `**${display}**`;
  }
  return display;
}

function resolveEmbedColor(
  lines: readonly string[],
  actionLine?: string,
): number {
  const headline = lines
    .filter((line) => !isDataLine(line) && !line.startsWith("⚠️"))
    .join(" ")
    .toLowerCase();
  const action = (actionLine ?? "").toLowerCase();
  const primary = action || headline;
  const classifier = `${primary} ${headline}`;

  const stageColor = resolveStageColor(primary) ?? resolveStageColor(classifier);
  if (stageColor !== null) return stageColor;
  if (classifier.includes("cancelled")) return 0x95a5a6;
  if (classifier.includes("update")) return 0x9b59b6;
  if (classifier.includes("sell")) return 0xe74c3c;
  if (classifier.includes("buy")) return 0x2ecc71;
  return 0x5865f2;
}

function resolveStageColor(text: string): number | null {
  if (text.includes("stop loss hit") || text.includes("cut loss")) return 0xe74c3c;
  if (text.includes("partial stop loss")) return 0xe74c3c;
  if (text.includes("break-even")) return 0x95a5a6;
  if (text.includes("full tp")) return 0xf1c40f;
  if (text.includes("tp5")) return 0xf39c12;
  if (text.includes("tp4")) return 0x9b59b6;
  if (text.includes("tp3")) return 0x3498db;
  if (text.includes("tp2")) return 0x1abc9c;
  if (text.includes("tp1") || text.includes("take profit")) return 0x2ecc71;
  return null;
}
