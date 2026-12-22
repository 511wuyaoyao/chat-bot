/**
 * Home 日历页面允许依赖和接收的上游边界。
 */

import type { debugApi } from "../../api";
import { useState } from "react";
import type { KeyboardEvent, RefObject } from "react";
import type {
  ScheduleEventItem,
  ScheduleMarkerItem,
  ScheduleRecordItem,
  ScheduleSnapshot,
  ScheduleTaskItem,
  ScheduleTimeRule,
  ScheduleUrgency,
  StatisticsSnapshot,
} from "../../types";
import type { CALENDAR_MESSAGES } from "../../../../messages";
import type { ArrowLeft, Activity, Moon, Wallet, CalendarDays, ChartColumnIncreasing, Check, ChevronDown, ChevronUp, CircleAlert, CircleCheck, Circle, ClockArrowUp, ListTodo, X } from "lucide-react";
import "react-dom";
import "../../../../utils/schedule-parser/output";
