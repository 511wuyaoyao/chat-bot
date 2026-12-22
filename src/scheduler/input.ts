/**
 * scheduler 目录允许依赖和接收的上游边界。
 */

import "../config/output";
import "../tools/schedule_tools/output";
import "../utils/logger";
import type { logger, nowLocal, onDataChange } from "../utils/output";
import "../utils/time-utils";
import "../prompt/output";
import "../messages";
import "../debug-panel/backend/output";
import "node:child_process";
import "node:fs";
import "node:path";
import "node:readline";
import type { InternalMessage } from "../platform/output";
import type { createTrigger, triggerConfig } from "../router/trigger/output";
