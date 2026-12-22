/**
 * attention 目录允许依赖和接收的上游边界。
 */

import type fs from "fs";
import type path from "path";
import type { config } from "../../config/output";
import type { buildGroupChatAttentionPrompt } from "../../prompt/output";
import type { findEntryField, scanTree } from "../../tools/data_tools/output";
import type { nowISO, nowLocal } from "../../utils/time-utils";
