/**
 * 路由模式状态管理：维护每个用户的当前对话路由模式（assistant / codex）及外部模式上下文参数。
 */

export type RouteMode = "assistant" | "codex";

export interface CodexRouteState {
  cwd?: string;
  threadId?: string;
}

interface UserModeEntry {
  mode: RouteMode;
  codex: CodexRouteState;
}

const userModes = new Map<string, UserModeEntry>();

function ensureEntry(userId: string): UserModeEntry {
  let entry = userModes.get(userId);
  if (!entry) {
    entry = { mode: "assistant", codex: {} };
    userModes.set(userId, entry);
  }
  return entry;
}

/** 获取用户当前路由模式，默认为 assistant。 */
export function getUserRouteMode(userId: string): RouteMode {
  return userModes.get(userId)?.mode ?? "assistant";
}

/** 切换用户当前路由模式。 */
export function setUserRouteMode(userId: string, mode: RouteMode): void {
  ensureEntry(userId).mode = mode;
}

/** 获取用户当前的 Codex 路由配置快照。 */
export function getCodexRouteState(userId: string): CodexRouteState {
  const entry = userModes.get(userId);
  return entry ? { ...entry.codex } : {};
}

/** 更新用户的 Codex 路由配置（工作目录 / 绑定线程）。 */
export function updateCodexRouteState(userId: string, patch: Partial<CodexRouteState>): CodexRouteState {
  const entry = ensureEntry(userId);
  if (patch.cwd !== undefined) entry.codex.cwd = patch.cwd;
  if (patch.threadId !== undefined) entry.codex.threadId = patch.threadId;
  return { ...entry.codex };
}

/** 测试用：清空内存中的路由模式状态。 */
export function clearRouteModeForTest(): void {
  userModes.clear();
}
