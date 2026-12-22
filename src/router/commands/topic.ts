/**
 * /topic — 直接与话题管家对话
 * 复用 topic-agent 同一套 prompt + 上下文，不单独建 topic-chat
 */

import path from "path";
import { commandRegistry } from "./registry";
import { getOrCreateSession } from "../data-index";
import { agentLoop } from "../../agent/agent-loop";
import { pushTopic } from "../../agent/attention/topic_queue";
import {
  applyTopicToEntryArgs,
  linkTopicEntryAfterWrite,
  resolveEntryWriteTopic,
} from "../../agent/attention/topic_entry_link";
import { toolRegistry, ToolDefinition } from "../../agent/tool-registry";
import { config } from "../../config/output";
import { buildPromptTopic } from "../../prompt";
import { logger } from "../../utils/logger";
import {
  latestAssistantUsageSince,
  updateLatestAssistantCompactionHintsSince,
} from "../../agent/session/set";
import { maybeCompactContext } from "../../agent/session/context-manager";
import type { StoredMessage } from "../../agent/session/utils/types";

const DATA_ROOT = path.resolve(process.cwd(), "data");

const SELECTED = [
  "push_topic",
  "get_tree",
  "get_entry",
  "add_entry",
  "update_entry",
  "delete_entry",
  "create_folder",
  "update_folder",
  "delete_folder",
  "delete_file",
];

function getTools(): ToolDefinition[] {
  return SELECTED.map((name) => {
    const def = toolRegistry.getDefinitions().find((d) => d.function.name === name);
    if (!def) throw new Error(`Topic 选用了未注册的工具: ${name}`);
    return def;
  });
}

commandRegistry.register({
  name: "topic",
  description: "与话题管家对话，查看/管理追踪中的话题",
  async execute(userId: string, args: string[]): Promise<string> {
    const mainSid = getOrCreateSession(userId);
    const userText = args.join(" ").trim() || "展示当前追踪话题列表";
    const topicText = [
      "【当前模式：主动对话】",
      `用户：${userText}`,
    ].join("\n");

    const sessionId = `${mainSid}_topic`;
    const storageDir = path.join(DATA_ROOT, userId, "session", mainSid, "topic");
    const startedAt = Date.now();
    const compactionHints: NonNullable<StoredMessage["compactionHints"]> = {};
    const tools = getTools();
    /** 本次运行最近一次 push_topic 的话题；为空表示还没标注话题，不写条目侧关联。 */
    let currentTopic: string | undefined;

    try {
      const reply = await agentLoop(sessionId, userId, topicText, undefined, {
        systemPrompt: buildPromptTopic(tools),
        tools,
        actor: "topic-agent",
        mainSessionId: mainSid,
        storageDir,
        maxIterations: config.topic.maxIterations,
        model: config.topic.model,
        temperature: config.topic.temperature,
        maxTokens: config.topic.maxTokens,
        executeTool: async (name, args) => {
          if (name === "push_topic") {
            currentTopic = String(args.topic);
            const added = pushTopic(
              userId, mainSid,
              String(args.topic), String(args.source), String(args.summary),
              String(args.persist) as "yes" | "ask" | "no",
              args.askMessageId as number | undefined
            );
            compactionHints.topicWritten = true;
            return { added, topic: args.topic, persist: args.persist };
          }
          // 本次写入归属的话题：模型显式指定（工具参数 topic）优先，否则用本轮最近一次 push_topic。
          const writeTopic = resolveEntryWriteTopic({ args, userId, mainSessionId: mainSid, fallbackTopic: currentTopic });

          // 条目侧：写入前把话题并入条目的「话题」字段。
          if (writeTopic) {
            applyTopicToEntryArgs({ toolName: name, args, userId, topic: writeTopic });
          }
          const result = await toolRegistry.execute(name, args, userId);
          if (DATA_MUTATION_TOOLS.has(name)) {
            compactionHints.dataMutated = true;
          }
          // 话题侧：写入成功后登记 topic → 条目（删除条目时移除引用）。
          if (writeTopic) {
            linkTopicEntryAfterWrite({ userId, mainSessionId: mainSid, topic: writeTopic, toolName: name, args, result });
          }
          return result;
        },
      });

      updateLatestAssistantCompactionHintsSince(sessionId, startedAt, compactionHints, storageDir);
      const usage = latestAssistantUsageSince(sessionId, startedAt, storageDir);
      if (usage) {
        maybeCompactContext({
          sessionId,
          actor: "topic-agent",
          usage,
          baseDir: storageDir,
        });
      }
      return reply;
    } catch (err) {
      logger.warn("Topic 命令失败", { error: String(err) });
      return "话题管家暂时不可用。";
    }
  },
});

const DATA_MUTATION_TOOLS = new Set([
  "add_entry",
  "update_entry",
  "delete_entry",
  "create_folder",
  "update_folder",
  "delete_folder",
  "delete_file",
]);
