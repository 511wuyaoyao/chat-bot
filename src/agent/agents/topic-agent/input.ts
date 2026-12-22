/**
 * topic-agent 目录允许依赖和接收的上游边界。
 */

import type path from "path";
import type { agentLoop } from "../../agent-loop";
import type { getAllTopics, pushTopic } from "../../attention/topic_queue";
import type { toolRegistry, ToolDefinition } from "../../tool-registry";
import type { logger } from "../../../utils/logger";
import type { buildPromptTopic } from "../../../prompt";
import type { config } from "../../../config/output";
import type {
  latestAssistantUsageSince,
  updateLatestAssistantCompactionHintsSince,
  updateMessageTopicByRound,
} from "../../session/set";
import type { maybeCompactContext } from "../../session/context-manager";
import type { StoredMessage } from "../../session/utils/types";
