/**
 * 记账目录允许接收的外部依赖。
 */

import type { notifyDataChange, nowLocal } from "../../utils/output";
import type { createMarker, deleteMarker, readMarkers, updateMarker, Marker, registerTransactionSource } from "../schedule_tools/marker/output";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { config } from "../../config/output";
import { logger } from "../../utils/logger";
import { ACCOUNTING_MESSAGES } from "../../messages";
