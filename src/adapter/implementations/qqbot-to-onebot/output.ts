/**
 * qqbot-to-onebot 目录允许向外暴露的公开边界。
 */

export { createQQBotToOneBot11Adapter } from "./adapter";
export type { QQBotToOneBot11AdapterOptions } from "./adapter";
export type {
  QQBotAccessTokenResponse,
  QQBotAuthor,
  QQBotClientOptions,
  QQBotEventType,
  QQBotMessageEvent,
  QQBotSendMessageResponse,
  QQBotWebhookPayload,
} from "./types";
