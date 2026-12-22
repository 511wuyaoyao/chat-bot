/**
 * Debug React 前端跨页面复用展示组件。
 */

import type { DebugMessage, VisibilityFilters } from "../types";
import { sessionThinkingContent, shouldShowMessageInSession, shouldShowThinkingInSession } from "../utils/sessions";
import { messageContent } from "../utils/view";

export function MessageBlock({ message, filters }: { message?: DebugMessage; filters?: VisibilityFilters }) {
  if (!message) return <div className="message muted">No message</div>;

  if (filters && !shouldShowMessageInSession(message, filters)) return null;

  const isCompressed = message.deleted === true;
  const isCheckpoint = message.compactionLayer === "checkpoint";
  const topic = typeof message.topic === "string" ? message.topic.trim() : "";
  const isAttention = message.role === "system" && isAttentionMessage(message);

  return (
    <div className={`message ${isCompressed ? "deleted" : ""} ${roleClass(message.role)}`}>
      <div className="message-role">
        <span>{message.role || "-"}</span>
        <span className="message-badges">
          {isAttention && <span className="topic-badge">Attention</span>}
          {topic && <span className="topic-badge">{topic}</span>}
          {isCompressed && (
            <span className="compressed-badge">
              Compressed {message.compactionLayer ? `L${message.compactionLayer}` : "L?"}
              {message.deletedReason ? ` · ${message.deletedReason}` : ""}
            </span>
          )}
          {isCheckpoint && <span className="compressed-badge">Checkpoint</span>}
        </span>
      </div>
      {!filters?.hideSource && <pre>{JSON.stringify(message, null, 2)}</pre>}
      {shouldShowThinkingInSession(message, filters) && (
        <details className="message-thinking">
          <summary>Thinking</summary>
          <pre>{sessionThinkingContent(message)}</pre>
        </details>
      )}
      <div className="message-content">{messageContent(message)}</div>
    </div>
  );
}

function isAttentionMessage(message: DebugMessage): boolean {
  const content = messageContent(message).trimStart();
  return content.startsWith("当前数据目录") || content.startsWith("当前时间：");
}

export function JsonBlock({ value }: { value: unknown }) {
  return <pre>{JSON.stringify(value, null, 2)}</pre>;
}

export function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="status-card">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

function roleClass(role?: string): string {
  if (role === "user") return "message-role-user";
  if (role === "assistant") return "message-role-assistant";
  if (role === "system") return "message-role-system";
  if (role === "tool") return "message-role-tool";
  return "message-role-unknown";
}
