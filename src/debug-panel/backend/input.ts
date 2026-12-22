/**
 * debug-panel/backend 目录允许依赖和接收的上游边界。
 */

import type express from "express";
import type fs from "node:fs";
import type path from "node:path";
import type { createServer } from "node:http";
import type { ViteDevServer } from "vite/dist/node/index";
import type { FRONTEND_MESSAGES } from "../../messages";
import type { buildQQIdentityConfig, parseQQUsersJson } from "../../config/identity";
import type { config, validateConfig } from "../../config/output";
import type { parseBoolean, parseNumber, parseStringList } from "../../config/parsers";
import type { StoredMessage } from "../../agent/session/utils/types";
import type { logger, onDataChange, shiftDateKey, todayStr } from "../../utils/output";
import type { CALENDAR_MESSAGES, DELIVERY_MESSAGES } from "../../messages";
import type { DEBUG_PANEL_ROUTE } from "../contracts/output";
import type { FrontendPreferenceSnapshot } from "../contracts/output";
import type { ScheduleSnapshot } from "../contracts/output";
import type { StatisticsSnapshot } from "../contracts/output";
import type { getAccountingReport } from "../../tools/accounting_tools/output";
import type {
  DELIVERY_WINDOW_MAX_DAYS,
  DELIVERY_WINDOW_MIN_DAYS,
  DeliverySettingsError,
  DeliveryStoreError,
  SCAN_INTERVAL_MAX_SECONDS,
  SCAN_INTERVAL_MIN_SECONDS,
  getUltimateDeliveries,
  getDisplayDeliveries,
  readRecords,
  readDeliverySettings,
  changeDeliveryCompletion,
  markDeliveryIncomplete,
  changeDeliverySchedule,
  updateDeliverySettings,
} from "../../tools/schedule_tools/output";
