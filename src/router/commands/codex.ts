/**
 * /codex — 切换与管理 Codex 专控模式指令
 */

import { CODEX_COMMAND_MESSAGES } from "../../messages";
import {
  getCodexRouteState,
  getUserRouteMode,
  setUserRouteMode,
  updateCodexRouteState,
} from "../mode-state";
import { commandRegistry } from "./registry";

commandRegistry.register({
  name: "codex",
  description: CODEX_COMMAND_MESSAGES.description,
  async execute(userId: string, args: string[]): Promise<string> {
    const sub = args[0]?.toLowerCase();

    if (!sub || sub === "on") {
      const cwd = args.slice(1).join(" ").trim() || undefined;
      setUserRouteMode(userId, "codex");
      const state = cwd ? updateCodexRouteState(userId, { cwd }) : getCodexRouteState(userId);
      return CODEX_COMMAND_MESSAGES.switchedToCodex(state.cwd, state.threadId);
    }

    if (sub === "off" || sub === "exit") {
      setUserRouteMode(userId, "assistant");
      return CODEX_COMMAND_MESSAGES.switchedToAssistant;
    }

    if (sub === "status") {
      const mode = getUserRouteMode(userId);
      const state = getCodexRouteState(userId);
      return CODEX_COMMAND_MESSAGES.status(mode, state.cwd, state.threadId);
    }

    if (sub === "cwd") {
      const cwd = args.slice(1).join(" ").trim();
      if (!cwd) return CODEX_COMMAND_MESSAGES.missingCwd;
      updateCodexRouteState(userId, { cwd });
      return CODEX_COMMAND_MESSAGES.cwdUpdated(cwd);
    }

    if (sub === "thread") {
      const threadId = args[1]?.trim();
      if (!threadId) return CODEX_COMMAND_MESSAGES.missingThreadId;
      updateCodexRouteState(userId, { threadId });
      return CODEX_COMMAND_MESSAGES.threadUpdated(threadId);
    }

    return CODEX_COMMAND_MESSAGES.usage;
  },
});
