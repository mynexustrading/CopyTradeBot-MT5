import { loadConfig } from "./config.js";
import { getDb } from "./db/database.js";
import { createApp } from "./app.js";
import { TelegramService } from "./services/telegram.js";
import { DiscordService } from "./services/discord.js";

function main(): void {
  const config = loadConfig();
  const db = getDb(config.dbPath);
  const telegram = new TelegramService(
    config.telegramBotToken,
    config.telegramChatId,
  );
  const discord = config.discordWebhookUrl
    ? new DiscordService(config.discordWebhookUrl)
    : undefined;

  const app = createApp({
    db,
    webhookSecret: config.webhookSecret,
    telegram,
    discord,
    signalFilter: {
      account: config.allowedAccount,
      magic: config.allowedMagic,
    },
  });

  app.listen(config.port, () => {
    console.log(`[Relay] Listening on port ${config.port}`);
  });
}

main();
