import "dotenv/config";

interface Config {
  readonly port: number;
  readonly webhookSecret: string;
  readonly telegramBotToken: string;
  readonly telegramChatId: string;
  readonly dbPath: string;
  readonly allowedAccount: string;
  readonly discordWebhookUrl?: string;
}

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: parseInt(process.env["PORT"] ?? "3000", 10),
    webhookSecret: requireEnv("WEBHOOK_SECRET"),
    telegramBotToken: requireEnv("TELEGRAM_BOT_TOKEN"),
    telegramChatId: requireEnv("TELEGRAM_CHAT_ID"),
    dbPath: process.env["DB_PATH"] ?? "./data/relay.db",
    allowedAccount: requireEnv("ALLOWED_ACCOUNT"),
    discordWebhookUrl: process.env["DISCORD_WEBHOOK_URL"],
  };
}
