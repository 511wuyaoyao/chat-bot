// 每轮独立的会话视图。只有正常读写模式可以替换原会话的注意力。
import { get } from "./get";
import { getCache, set, replaceAttention, recallUserMessage } from "./set";

export function openRunSession(sessionId: string, userId: string, baseDir?: string,
  { readContext = true, writeContext = true } = {}) {
  const shared = readContext && writeContext;
  const history = readContext ? getCache(sessionId, baseDir) : [];
  return {
    history,
    messages(systemPrompt?: string) {
      return get(sessionId, userId, { systemPrompt, baseDir, history: shared ? undefined : history });
    },
    attention(content: string) {
      if (shared) return replaceAttention(sessionId, content, baseDir);
      for (const item of history) if (item.attention) item.deleted = true;
      if (content) history.push({ role: "system", attention: true, content });
    },
    append(message: Parameters<typeof set>[1]) {
      if (writeContext) set(sessionId, message, baseDir);
    },
    recall(id: number) {
      if (writeContext) recallUserMessage(sessionId, id, baseDir);
    },
  };
}
