/**
 * Topic Agent
 * 独立消费者：从对话队列取一轮对话 → 分析 → push_topic 标注话题
 * 上下文存储在 session/{mainSessionId}/topic/
 * 一个 main 会话生命周期内复用同一个 topic 会话
 */

import path from "path";
import { agentLoop } from "../../agent-loop";
import { countTopicDialogue, getAllTopics, pushTopic } from "../../attention/topic_queue";
import {
  applyTopicToEntryArgs,
  ENTRY_WRITE_TOOLS,
  linkTopicEntryAfterWrite,
  resolveEntryWriteTopic,
} from "../../attention/topic_entry_link";
import { toolRegistry, ToolDefinition } from "../../tool-registry";
import { logger } from "../../../utils/logger";
import { buildPromptTopic } from "../../../prompt";
import { config } from "../../../config/output";
import type { DialogueItem } from "./queue";
import {
  latestAssistantUsageSince,
  updateLatestAssistantCompactionHintsSince,
  updateMessageTopicByRound,
} from "../../session/set";
import { maybeCompactContext, scheduleCheckpointCompaction } from "../../session/context-manager";
import type { StoredMessage } from "../../session/utils/types";

const DATA_ROOT = path.resolve(process.cwd(), "data");

/** Topic Agent 工具：话题 + 知识库读写 */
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
  "update_memory",
];

function getTopicTools(): ToolDefinition[] {
  return SELECTED.map((name) => {
    const def = toolRegistry.getDefinitions().find((d) => d.function.name === name);
    if (!def) throw new Error(`Topic Agent 选用了未注册的工具: ${name}`);
    return def;
  });
}

function buildPassiveAnalysisText(dialogue: DialogueItem): string {
  return [
    "【当前模式：被动分析】",
    `用户：${dialogue.userMessage}`,
    `助手：${dialogue.assistantReply}`,
  ].join("\n");
}

export async function topicAgent(
  userId: string,
  mainSessionId: string,
  dialogue: DialogueItem
): Promise<void> {
  const sessionId = `${mainSessionId}_topic`;

  try {
    const text = buildPassiveAnalysisText(dialogue);

    const storageDir = path.join(DATA_ROOT, userId, "session", mainSessionId, "topic");
    const startedAt = Date.now();
    const compactionHints: NonNullable<StoredMessage["compactionHints"]> = {};
    const tools = getTopicTools();
    /** 本次运行最近一次 push_topic 的话题；为空表示还没标注话题，不写条目侧关联。 */
    let currentTopic: string | undefined;

    await agentLoop(sessionId, userId, text, undefined, {
      // 主会话与后台提炼共用原消息 ID，撤回时可定位同一轮。
      messageId: Number.isSafeInteger(Number(dialogue.userMessageId)) ? Number(dialogue.userMessageId) : undefined,
      systemPrompt: buildPromptTopic(tools),
      tools,
      actor: "topic-agent",
      mainSessionId,
      storageDir,
      maxIterations: config.topic.maxIterations,
      model: config.topic.model,
      temperature: config.topic.temperature,
      maxTokens: config.topic.maxTokens,
      executeTool: async (name, args) => {
        if (name === "push_topic") {
          const topic = String(args.topic);
          currentTopic = topic;
          const topicExists = getAllTopics(userId, mainSessionId)
            .some((item) => item.topic === topic);
          let added = false;
          if (!topicExists) {
            added = pushTopic(
              userId, mainSessionId,
              topic, String(args.source), String(args.summary),
              String(args.persist) as "yes" | "ask" | "no",
              args.askMessageId as number | undefined
            );
          }
          // 按轮次标注：本轮用户消息到最终回复之间的工具调用与工具结果也一并带上 topic。
          const updatedMessages = updateMessageTopicByRound(
            mainSessionId,
            {
              userMessageId: dialogue.userMessageId,
              assistantMessageId: dialogue.assistantMessageId,
            },
            topic,
            path.join(DATA_ROOT, userId, "session", mainSessionId, "main")
          );
          if (updatedMessages > 0) {
            countTopicDialogue(userId, mainSessionId, topic, dialogue.userMessageId);
          }
          compactionHints.topicWritten = updatedMessages > 0 || compactionHints.topicWritten;
          return {
            added,
            marked: updatedMessages > 0,
            updatedMessages,
            topic: args.topic,
            persist: args.persist,
          };
        }
        // 本次写入归属的话题：模型显式指定（工具参数 topic）优先，否则用本轮最近一次 push_topic。
        const writeTopic = resolveEntryWriteTopic({ args, userId, mainSessionId, fallbackTopic: currentTopic });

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
          linkTopicEntryAfterWrite({ userId, mainSessionId, topic: writeTopic, toolName: name, args, result });
        } else if (ENTRY_WRITE_TOOLS.has(name)) {
          logger.debug("条目写入没有话题归属，跳过双向关联", { tool_name: name, title: String(args.title ?? "") });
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
      scheduleCheckpointCompaction({
        sessionId,
        actor: "topic-agent",
        usage,
        baseDir: storageDir,
      });
    }
  } catch (err) {
    logger.debug("Topic Agent 失败", { error: String(err) });
  }
}

const DATA_MUTATION_TOOLS = new Set([
  "add_entry",
  "update_entry",
  "delete_entry",
  "create_folder",
  "update_folder",
  "delete_folder",
  "delete_file",
  "update_memory",
]);
