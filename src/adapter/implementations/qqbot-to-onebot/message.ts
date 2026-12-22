/**
 * OneBot11 消息与 QQ 官方机器人发送 payload 之间的转换。
 * QQ 官方的文本与富媒体不能在同一条消息里发送，因此这里把消息段拆成按序的 part 列表。
 */

import type { OneBotMessage, OneBotMessageSegment } from "../../protocol/onebot11";

/** 一个 part 对应一次 QQ 官方发送：文本或图片（url 缺失表示无法上传，由调用方降级处理）。 */
export type QQBotMessagePart =
  | { kind: "text"; content: string }
  | { kind: "image"; url?: string };

export interface QQBotMessagePlan {
  parts: QQBotMessagePart[];
  referenceMessageId?: string;
}

const HTTP_URL_PATTERN = /^https?:\/\//i;

export function oneBotMessageToQQBotParts(message: OneBotMessage): QQBotMessagePlan {
  if (typeof message === "string") {
    return { parts: message.trim() ? [{ kind: "text", content: message }] : [] };
  }

  const parts: QQBotMessagePart[] = [];
  let referenceMessageId: string | undefined;

  for (const segment of message) {
    if (segment.type === "reply") {
      referenceMessageId ??= readSegmentId(segment);
      continue;
    }

    if (segment.type === "at") continue;

    if (segment.type === "image") {
      parts.push({ kind: "image", url: readImageUrl(segment) });
      continue;
    }

    if (segment.type === "text") {
      const content = readSegmentText(segment);
      if (content) appendTextPart(parts, content);
      continue;
    }

    appendTextPart(parts, `[${segment.type}]`);
  }

  return { parts, ...(referenceMessageId ? { referenceMessageId } : {}) };
}

function appendTextPart(parts: QQBotMessagePart[], content: string): void {
  const last = parts[parts.length - 1];
  if (last && last.kind === "text") {
    last.content += content;
    return;
  }
  parts.push({ kind: "text", content });
}

function readSegmentId(segment: OneBotMessageSegment): string | undefined {
  const id = "data" in segment && segment.data ? (segment.data as Record<string, unknown>).id : undefined;
  if (typeof id === "string" && id.trim()) return id.trim();
  if (typeof id === "number" || typeof id === "bigint") return String(id);
  return undefined;
}

function readSegmentText(segment: OneBotMessageSegment): string {
  const text = "data" in segment && segment.data ? (segment.data as Record<string, unknown>).text : undefined;
  return typeof text === "string" ? text : "";
}

function readImageUrl(segment: OneBotMessageSegment): string | undefined {
  const data = "data" in segment && segment.data ? segment.data as Record<string, unknown> : undefined;
  return readHttpUrl(data?.url) ?? readHttpUrl(data?.file);
}

function readHttpUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const url = value.trim();
  return HTTP_URL_PATTERN.test(url) ? url : undefined;
}
