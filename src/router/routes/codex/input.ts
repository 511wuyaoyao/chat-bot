/**
 * router/routes/codex 目录允许依赖和接收的上游边界。
 */

import type { ProgressCallback } from "../../../agent/agent-loop";
import type { ROUTER_MODE_MESSAGES } from "../../../messages";
import type { InternalMessage } from "../../../platform/output";
import type { getCodexRouteState } from "../../mode-state";
