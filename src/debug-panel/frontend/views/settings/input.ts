/**
 * settings 页面允许依赖和接收的上游边界。
 */

import "react";
import type { DESKTOP_BOTTOM_EXTRA_MAX } from "../../output";
import type { SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_MIN_DAYS } from "../../../contracts/output";
import type { RotateCcw, Volume2, SlidersHorizontal, Type, Palette, Bell } from "lucide-react";
import type { CALENDAR_MESSAGES } from "../../../../messages";
import type { emitGearClick } from "../../audio/output";
import type { ColorPicker, ColorPickerLabels } from "../../components/output";
import type {
  DAY_HEAD_FONT_SIZE_RANGE,
  DAY_HEAD_FONT_WEIGHT_RANGE,
  OCCURRENCE_FONT_SIZE_RANGE,
  OCCURRENCE_FONT_WEIGHT_RANGE,
  overdueCardVars,
  overdueStackVars,
} from "../../utils/output";
import type { OverduePalette, OverdueTier } from "../../utils/output";
import type { debugApi } from "../../api";
import type { CalendarPreferences, CalendarSoundTone, ScheduleSettings } from "../../types";
