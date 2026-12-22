/**
 * 基于 QQ 官方机器人 Gateway/Webhook 与 OpenAPI 的 OneBot11 子集适配器。
 */

import express, { Request, Response } from "express";
import http from "http";
import type {
  OneBot11AdapterOptions,
  OneBot11Runtime,
  OneBotDeleteMsgRequest,
  OneBotGetMsgData,
  OneBotGetMsgRequest,
  OneBotMessage,
  OneBotSendGroupMsgRequest,
  OneBotSendMsgData,
  OneBotSendMsgRequest,
  OneBotSendPrivateMsgRequest,
} from "../../protocol/onebot11";
import { QQBotOfficialClient } from "./client";
import { QQBotGatewayClient } from "./gateway";
import { oneBotMessageToQQBotParts, QQBotMessagePart } from "./message";
import {
  officialMessageIdForOneBotMessageId,
  qqBotRawEventToOneBot11,
  referencedOfficialMessageId,
} from "./to-onebot11";
import type { QQBotGatewayTransport, QQBotWebhookPayload } from "./types";

const MAX_DELETE_MSG_MAPPING_SIZE = 1000;
const MAX_MEDIA_CACHE_SIZE = 200;
const MEDIA_CACHE_TTL_SKEW_MS = 60_000;

type SentMessageTarget =
  | { type: "private"; targetId: string; msgId: string }
  | { type: "group"; targetId: string; msgId: string };

interface CachedMedia {
  fileInfo: string;
  expiresAt: number;
}

export interface QQBotToOneBot11AdapterOptions extends OneBot11AdapterOptions {
  appId: string;
  appSecret: string;
  apiBaseUrl?: string;
  apiTimeoutMs?: number;
  webhookPath?: string;
  transport?: QQBotGatewayTransport;
  intents?: number;
  /** 图片无法上传或发送时发给用户的降级文本（由 platform 注入，避免 adapter 硬编码文案）。 */
  imageFallbackText: string;
}

class QQBotBackedOneBot11Adapter implements OneBot11Runtime {
  private app = express();
  private server: http.Server | null = null;
  private client: QQBotOfficialClient;
  private gateway: QQBotGatewayClient;
  private sentMessages = new Map<number, SentMessageTarget>();
  private officialMessageIds = new Map<number, string>();
  private mediaCache = new Map<string, CachedMedia>();

  constructor(private options: QQBotToOneBot11AdapterOptions) {
    this.client = new QQBotOfficialClient({
      appId: options.appId,
      appSecret: options.appSecret,
      apiBaseUrl: options.apiBaseUrl,
      apiTimeoutMs: options.apiTimeoutMs,
      logger: options.logger,
    });
    this.gateway = new QQBotGatewayClient({
      client: this.client,
      intents: options.intents,
      summaryMinutes: options.wsPingSummaryMinutes,
      rawEventLogEnabled: options.rawEventLogEnabled,
      logger: options.logger,
      onEvent: options.onEvent,
    });
    this.options.logger.info("QQ 官方机器人 OpenAPI client 已初始化", {
      api_base_url: options.apiBaseUrl,
      api_timeout_ms: options.apiTimeoutMs,
      pid: process.pid,
    });

    this.app.use(express.json());
    this.app.get("/health", (_req: Request, res: Response) => {
      res.json({ status: "ok", adapter: "qqbot-to-onebot", transport: this.transport });
    });
    this.app.post(this.webhookPath, async (req: Request, res: Response) => {
      await this.handleWebhook(req.body as QQBotWebhookPayload, res);
    });
  }

  start(): void {
    if (this.transport === "websocket") {
      void this.gateway.start();
      return;
    }

    this.server = http.createServer(this.app);
    this.server.listen(this.options.port, () => {
      this.options.logger.info(`QQ 官方机器人 OneBot11 子集适配器已启动，监听端口 ${this.options.port}`);
      this.options.logger.info(`QQ 官方机器人 Webhook 入口: http://127.0.0.1:${this.options.port}${this.webhookPath}`);
    });
  }

  stop(): void {
    this.gateway.stop();
    if (this.server) this.server.close();
    this.server = null;
  }

  async sendPrivateMsg(request: OneBotSendPrivateMsgRequest): Promise<OneBotSendMsgData | null> {
    try {
      return await this.sendMessageParts("private", String(request.user_id), request.message);
    } catch (err) {
      this.options.logger.error("QQ 官方机器人发送私聊消息失败", {
        user_id: request.user_id,
        error: String(err),
      });
      return null;
    }
  }

  async sendGroupMsg(request: OneBotSendGroupMsgRequest): Promise<OneBotSendMsgData | null> {
    try {
      return await this.sendMessageParts("group", String(request.group_id), request.message);
    } catch (err) {
      this.options.logger.error("QQ 官方机器人发送群消息失败", {
        group_id: request.group_id,
        error: String(err),
      });
      return null;
    }
  }

  /**
   * 按 part 顺序串行发送：文本与图片各占一条 QQ 消息，message_reference 只挂在首条文本上。
   * 返回首条成功消息的 OneBot message_id；本次发送的全部消息都登记进撤回映射。
   */
  private async sendMessageParts(
    type: "private" | "group",
    targetId: string,
    message: OneBotMessage
  ): Promise<OneBotSendMsgData | null> {
    const plan = oneBotMessageToQQBotParts(message);
    if (plan.parts.length === 0) {
      this.options.logger.warn("QQ 官方机器人发送消息失败：内容为空", { type, target_id: targetId });
      return null;
    }

    const referenceMessageId = this.resolveOfficialMessageId(plan.referenceMessageId);
    const firstTextIndex = plan.parts.findIndex((part) => part.kind === "text");
    const sentMessageIds: string[] = [];

    for (const [index, part] of plan.parts.entries()) {
      const reference = index === firstTextIndex ? referenceMessageId : undefined;
      const msgId = await this.sendMessagePart(type, targetId, part, reference);
      if (msgId) sentMessageIds.push(msgId);
    }

    if (sentMessageIds.length === 0) return null;

    let first: OneBotSendMsgData | null = null;
    for (const msgId of sentMessageIds) {
      const data = this.toSendMsgData(msgId);
      this.rememberSentMessage(data.message_id, { type, targetId, msgId });
      first ??= data;
    }
    return first;
  }

  private async sendMessagePart(
    type: "private" | "group",
    targetId: string,
    part: QQBotMessagePart,
    referenceMessageId?: string
  ): Promise<string | undefined> {
    if (part.kind === "text") {
      return this.sendTextPart(type, targetId, part.content, referenceMessageId);
    }

    if (!part.url) {
      this.options.logger.warn("QQ 官方机器人图片缺少可上传的 http(s) 直链，降级为占位文本", {
        type,
        target_id: targetId,
      });
      return this.sendTextPart(type, targetId, this.options.imageFallbackText, referenceMessageId);
    }

    try {
      return await this.sendImagePart(type, targetId, part.url, referenceMessageId, false);
    } catch (err) {
      this.options.logger.error("QQ 官方机器人发送图片失败，降级为占位文本", {
        type,
        target_id: targetId,
        url: part.url,
        error: String(err),
      });
      return this.sendTextPart(type, targetId, this.options.imageFallbackText, referenceMessageId);
    }
  }

  private async sendImagePart(
    type: "private" | "group",
    targetId: string,
    url: string,
    referenceMessageId: string | undefined,
    retried: boolean
  ): Promise<string | undefined> {
    const fileInfo = await this.resolveImageFileInfo(type, targetId, url);
    try {
      return await this.sendMediaMessage(type, targetId, fileInfo, referenceMessageId);
    } catch (err) {
      // file_info 可能已失效（含缓存命中与刚上传）：清缓存后用新上传重试一次。
      if (retried) throw err;
      this.mediaCache.delete(this.mediaCacheKey(type, targetId, url));
      return this.sendImagePart(type, targetId, url, referenceMessageId, true);
    }
  }

  private async sendMediaMessage(
    type: "private" | "group",
    targetId: string,
    fileInfo: string,
    referenceMessageId?: string
  ): Promise<string | undefined> {
    const response = type === "private"
      ? await this.client.sendC2CMediaMessage(targetId, fileInfo, referenceMessageId)
      : await this.client.sendGroupMediaMessage(targetId, fileInfo, referenceMessageId);
    return this.extractOfficialMsgId(response);
  }

  private async sendTextPart(
    type: "private" | "group",
    targetId: string,
    content: string,
    referenceMessageId?: string
  ): Promise<string | undefined> {
    try {
      const response = type === "private"
        ? await this.client.sendC2CMessage(targetId, content, referenceMessageId)
        : await this.client.sendGroupMessage(targetId, content, referenceMessageId);
      return this.extractOfficialMsgId(response);
    } catch (err) {
      this.options.logger.error("QQ 官方机器人发送文本消息失败", {
        type,
        target_id: targetId,
        error: String(err),
      });
      return undefined;
    }
  }

  private async resolveImageFileInfo(
    type: "private" | "group",
    targetId: string,
    url: string
  ): Promise<string> {
    const key = this.mediaCacheKey(type, targetId, url);
    const cached = this.mediaCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.fileInfo;

    const uploaded = type === "private"
      ? await this.client.uploadC2CMedia(targetId, url)
      : await this.client.uploadGroupMedia(targetId, url);
    const ttlMs = uploaded.ttlSeconds > 0
      ? uploaded.ttlSeconds * 1000 - MEDIA_CACHE_TTL_SKEW_MS
      : Number.POSITIVE_INFINITY;

    this.mediaCache.set(key, { fileInfo: uploaded.fileInfo, expiresAt: Date.now() + ttlMs });
    while (this.mediaCache.size > MAX_MEDIA_CACHE_SIZE) {
      const oldest = this.mediaCache.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.mediaCache.delete(oldest);
    }
    return uploaded.fileInfo;
  }

  private mediaCacheKey(type: "private" | "group", targetId: string, url: string): string {
    return `${type}:${targetId}:${url}`;
  }

  async sendMsg(request: OneBotSendMsgRequest): Promise<OneBotSendMsgData | null> {
    if (request.message_type === "private" || request.user_id !== undefined) {
      return this.sendPrivateMsg({
        user_id: request.user_id ?? 0,
        message: request.message,
        auto_escape: request.auto_escape,
      });
    }

    if (request.message_type === "group" || request.group_id !== undefined) {
      return this.sendGroupMsg({
        group_id: request.group_id ?? 0,
        message: request.message,
        auto_escape: request.auto_escape,
      });
    }

    this.options.logger.warn("QQ 官方机器人 send_msg 缺少 message_type/user_id/group_id，无法路由");
    return null;
  }

  async deleteMsg(request: OneBotDeleteMsgRequest): Promise<boolean> {
    const mapped = this.sentMessages.get(request.message_id);
    const msgId = mapped?.msgId ?? String(request.message_id);
    const userId = request.user_id === undefined
      ? (mapped?.type === "private" ? mapped.targetId : undefined)
      : String(request.user_id);
    const groupId = request.group_id === undefined
      ? (mapped?.type === "group" ? mapped.targetId : undefined)
      : String(request.group_id);

    try {
      if (groupId) {
        await this.client.deleteGroupMessage(groupId, msgId);
      } else if (userId) {
        await this.client.deleteC2CMessage(userId, msgId);
      } else {
        this.options.logger.warn("QQ 官方机器人撤回消息失败：缺少 user_id/group_id", {
          message_id: request.message_id,
        });
        return false;
      }

      this.sentMessages.delete(request.message_id);
      this.options.logger.info("QQ 官方机器人消息已撤回", {
        message_id: request.message_id,
        message_type: groupId ? "group" : "private",
      });
      return true;
    } catch (err) {
      this.options.logger.error("QQ 官方机器人撤回消息失败", {
        message_id: request.message_id,
        message_type: groupId ? "group" : "private",
        error: String(err),
      });
      return false;
    }
  }

  async getMsg(_request: OneBotGetMsgRequest): Promise<OneBotGetMsgData | null> {
    this.options.logger.warn("QQ 官方机器人 OneBot11 子集暂不支持 get_msg");
    return null;
  }

  private async handleWebhook(payload: QQBotWebhookPayload, res: Response): Promise<void> {
    try {
      if (this.options.rawEventLogEnabled) {
        this.options.logger.debug("QQ 官方机器人原始事件", {
          event_type: payload.t,
          sequence: payload.s,
          raw_preview: this.safeJsonPreview(payload, 500),
        });
      }

      const event = qqBotRawEventToOneBot11(payload);
      if (event) {
        if (event.post_type === "message") {
          this.rememberOfficialMessageId(event.message_id, this.extractOfficialMsgIdFromPayload(payload));
          this.rememberReferencedOfficialMessageId(payload);
        }
        await this.options.onEvent(event);
      }
      res.json({ status: "ok" });
    } catch (err) {
      this.options.logger.warn("QQ 官方机器人 Webhook 事件处理失败", { error: String(err) });
      res.status(500).json({ status: "failed" });
    }
  }

  private toSendMsgData(messageId: string | undefined): OneBotSendMsgData {
    const numeric = Number(messageId);
    if (Number.isInteger(numeric) && numeric > 0 && numeric <= Number.MAX_SAFE_INTEGER) {
      return { message_id: numeric };
    }
    return { message_id: this.hashToPositiveInt(messageId ?? `${Date.now()}`) };
  }

  private extractOfficialMsgId(response: Record<string, unknown>): string | undefined {
    const value = response.id ?? response.msg_id ?? response.message_id;
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" || typeof value === "bigint") return String(value);
    return undefined;
  }

  private rememberSentMessage(messageId: number, target: SentMessageTarget): void {
    this.sentMessages.set(messageId, target);
    this.rememberOfficialMessageId(messageId, target.msgId);
    while (this.sentMessages.size > MAX_DELETE_MSG_MAPPING_SIZE) {
      const oldest = this.sentMessages.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      this.sentMessages.delete(oldest);
      this.officialMessageIds.delete(oldest);
    }
  }

  private resolveOfficialMessageId(oneBotMessageId: string | undefined): string | undefined {
    if (!oneBotMessageId) return undefined;
    const numeric = Number(oneBotMessageId);
    if (Number.isInteger(numeric)) {
      return this.officialMessageIds.get(numeric)
        ?? officialMessageIdForOneBotMessageId(numeric)
        ?? oneBotMessageId;
    }
    return oneBotMessageId;
  }

  private rememberOfficialMessageId(oneBotMessageId: number | undefined, officialMessageId: string | undefined): void {
    if (!oneBotMessageId || !officialMessageId) return;
    this.officialMessageIds.set(oneBotMessageId, officialMessageId);
    while (this.officialMessageIds.size > MAX_DELETE_MSG_MAPPING_SIZE) {
      const oldest = this.officialMessageIds.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      this.officialMessageIds.delete(oldest);
    }
  }

  private extractOfficialMsgIdFromPayload(payload: QQBotWebhookPayload): string | undefined {
    const data = payload.d;
    const value = data?.msg_id ?? data?.id ?? data?.event_id ?? payload.id;
    if (typeof value === "string" && value.trim()) return value.trim();
    return undefined;
  }

  private rememberReferencedOfficialMessageId(payload: QQBotWebhookPayload): void {
    if (!payload.d) return;
    const officialMessageId = referencedOfficialMessageId(payload.d);
    if (!officialMessageId) return;
    this.rememberOfficialMessageId(this.hashToPositiveInt(officialMessageId), officialMessageId);
  }

  private hashToPositiveInt(value: string): number {
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
      hash = Math.imul(31, hash) + value.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash) || 1;
  }

  private safeJsonPreview(value: unknown, maxLength: number): string {
    try {
      return JSON.stringify(value).slice(0, maxLength);
    } catch {
      return "[unserializable]";
    }
  }

  private get webhookPath(): string {
    return this.options.webhookPath ?? "/qqbot/webhook";
  }

  private get transport(): QQBotGatewayTransport {
    return this.options.transport ?? "websocket";
  }
}

export function createQQBotToOneBot11Adapter(options: QQBotToOneBot11AdapterOptions): OneBot11Runtime {
  return new QQBotBackedOneBot11Adapter(options);
}
