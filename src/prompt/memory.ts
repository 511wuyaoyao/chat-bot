/**
 * 将当前用户的长期记忆组成每轮模型请求的系统消息。
 */

export function buildMemorySystemContent(
  memory: { userPreferences: string; longTermFacts: string; revision: string },
  includeRevision: boolean,
  main = false
): string {
  return [
    "以下是当前用户的长期记忆。它记录用户偏好和长期事实；若与本轮用户明确表达冲突，以本轮表达为准。",
    main ? "用户偏好" : "# 用户偏好",
    memory.userPreferences || "（暂无）",
    main ? "长期事实" : "# 长期事实",
    memory.longTermFacts || "（暂无）",
    ...(includeRevision ? [`记忆文档版本 revision：${memory.revision}。调用 update_memory 时传入此值。`] : []),
  ].join("\n\n");
}
