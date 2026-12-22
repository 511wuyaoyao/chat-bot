/**
 * main-agent 目录允许依赖和接收的上游边界。
 */

import type path from "path";
import type { agentLoop, ProgressCallback } from "../../agent-loop";
import type { AttentionRuntimeContext } from "../../attention";
import type { toolRegistry, ToolDefinition } from "../../tool-registry";
import type { execAgent } from "../exec-agent/output";
import type { buildPromptMain, buildTriggerMessage, STAY_SILENT } from "../../../prompt/output";
import type { config } from "../../../config/output";
import type { latestAssistantUsageSince, openRunSession } from "../../session/output";
import type { maybeCompactContext, scheduleCheckpointCompaction } from "../../session/context-manager";
