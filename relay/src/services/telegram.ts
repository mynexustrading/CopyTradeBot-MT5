import TelegramBot from "node-telegram-bot-api";

export class TelegramService {
  private readonly bot: TelegramBot;
  private readonly chatId: string;

  constructor(token: string, chatId: string) {
    this.bot = new TelegramBot(token, { polling: false });
    this.chatId = chatId;
  }

  async sendMessage(text: string): Promise<string> {
    const result = await this.bot.sendMessage(this.chatId, text, {
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
    return String(result.message_id);
  }

  async sendSticker(stickerFileId: string, replyToMessageId?: string): Promise<string> {
    const replyId = replyToMessageId ? Number.parseInt(replyToMessageId, 10) : NaN;
    const result = await this.bot.sendSticker(this.chatId, stickerFileId, Number.isFinite(replyId)
      ? { reply_to_message_id: replyId }
      : undefined);
    return String(result.message_id);
  }

  async editMessage(messageId: string, text: string): Promise<void> {
    await this.bot.editMessageText(text, {
      chat_id: this.chatId,
      message_id: Number(messageId),
      parse_mode: "HTML",
      disable_web_page_preview: true,
    });
  }

  async deleteMessage(messageId: string): Promise<void> {
    await this.bot.deleteMessage(this.chatId, Number(messageId));
  }
}

/** Stub for testing — records sent messages and stickers without hitting Telegram */
export class StubTelegramService extends TelegramService {
  readonly sentMessages: string[] = [];
  readonly sentMessageIds: string[] = [];
  readonly sentStickers: string[] = [];
  readonly sentStickerReplyTo: Array<string | undefined> = [];
  readonly editedMessages: { messageId: string; text: string }[] = [];
  readonly deletedMessages: string[] = [];
  readonly sentEvents: Array<"sticker" | "message"> = [];
  private counter = 1;

  constructor() {
    // Pass dummy values — we override network methods.
    super("dummy", "dummy");
  }

  override async sendMessage(text: string): Promise<string> {
    this.sentEvents.push("message");
    this.sentMessages.push(text);
    const messageId = String(this.counter++);
    this.sentMessageIds.push(messageId);
    return messageId;
  }

  override async sendSticker(stickerFileId: string, replyToMessageId?: string): Promise<string> {
    this.sentEvents.push("sticker");
    this.sentStickers.push(stickerFileId);
    this.sentStickerReplyTo.push(replyToMessageId);
    return String(this.counter++);
  }

  override async editMessage(messageId: string, text: string): Promise<void> {
    this.editedMessages.push({ messageId, text });
    const idx = this.sentMessageIds.indexOf(messageId);
    if (idx >= 0) {
      this.sentMessages[idx] = text;
    }
  }

  override async deleteMessage(messageId: string): Promise<void> {
    this.deletedMessages.push(messageId);
  }
}
