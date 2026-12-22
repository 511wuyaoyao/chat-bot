/**
 * push_topic 工具 — 标注当前对话的话题
 * 注册到全局工具目录，由 Topic Agent 选用执行
 */

import { PUSH_TOPIC_DEFINITION } from "../../prompt/tools/topic";

import { toolRegistry, ToolHandler } from "../../agent/tool-registry";
import { pushTopic } from "../../agent/attention/topic_queue";

function pushTopicTool(): ToolHandler {
  return {
    definition: PUSH_TOPIC_DEFINITION,
    async execute(args: Record<string, unknown>, userId: string) {
      // mainSessionId 由 Topic Agent 在执行时注入，此处 fallback
      const added = pushTopic(
        userId, "",
        String(args.topic), String(args.source), String(args.summary),
        String(args.persist) as "yes" | "ask" | "no",
        args.askMessageId as number | undefined
      );
      return { added, topic: args.topic, persist: args.persist };
    },
  };
}

toolRegistry.register(pushTopicTool());
