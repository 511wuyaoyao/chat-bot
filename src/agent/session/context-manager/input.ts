/**
 * context-manager 目录允许依赖和接收的外部边界。
 */

import { config } from "../../../config/output";
import { getLlmClient } from "../../llm-client";
import { logger } from "../../../utils/logger";
import { nowISO } from "../../../utils/time-utils";
import path from "path";
import "../../../prompt/output";
import { mutateContext } from "../set";
import type { StoredMessage } from "../utils/types";
