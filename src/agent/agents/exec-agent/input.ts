/**
 * exec-agent 目录允许依赖和接收的上游边界。
 */

import type path from "path";
import type { agentLoop, ProgressCallback } from "../../agent-loop";
import type { toolRegistry, ToolDefinition } from "../../tool-registry";
import type { config } from "../../../config/output";
import type { buildPromptExec } from "../../../prompt/output";
