/**
 * Frontend React 主框架。
 * 提供日历、设置与 Debug 三个一级入口，并持有项目共享的日历偏好。
 */

import { useEffect, useState } from "react";
import {
  Activity,
  Bug,
  CalendarDays,
  MessagesSquare,
  ServerCog,
  Settings,
  Settings2,
} from "lucide-react";
import { CALENDAR_MESSAGES } from "../../messages";
import { SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_MIN_DAYS, SCHEDULE_TRACK_RADIUS_DAYS } from "../contracts/output";
import type { AppSection, CalendarPreferences, CalendarSoundTone, DebugView } from "./types";
import { ConfigPage, HomePage, SessionsPage, SettingsPage, StatusPage, TracePage } from "./views/output";
import { viewLabel } from "./utils/view";
import { DEFAULT_OVERDUE_PALETTE } from "./utils/overdue-visuals";
import { installDesktopBottomInset, normalizeDesktopBottomExtra } from "./desktop-layout";
import { useSharedPreferences } from "./shared-preferences";
import type { OverdueHsl, OverduePalette } from "./utils/overdue-visuals";
import {
  DAY_HEAD_FONT_SIZE_RANGE,
  DAY_HEAD_FONT_WEIGHT_RANGE,
  OCCURRENCE_FONT_SIZE_RANGE,
  OCCURRENCE_FONT_WEIGHT_RANGE,
  clampFontSetting,
} from "./utils/output";

const PREFERENCES_STORAGE_KEY = "calendar-preferences-v1";
const OVERDUE_PALETTE_VERSION_KEY = "calendar-overdue-palette-version";
const OVERDUE_PALETTE_VERSION = 2;
const DEFAULT_CALENDAR_PREFERENCES: CalendarPreferences = {
  dailyPanelWidth: 340,
  pastDays: SCHEDULE_TRACK_RADIUS_DAYS,
  futureDays: SCHEDULE_TRACK_RADIUS_DAYS,
  soundEnabled: true,
  soundVolume: 70,
  soundTone: "balanced",
  dampingStrength: 150,
  showCancelled: false,
  desktopBottomExtra: 0,
  occurrenceFontSize: OCCURRENCE_FONT_SIZE_RANGE.defaultValue,
  occurrenceFontWeight: OCCURRENCE_FONT_WEIGHT_RANGE.defaultValue,
  dayHeadFontSize: DAY_HEAD_FONT_SIZE_RANGE.defaultValue,
  dayHeadFontWeight: DAY_HEAD_FONT_WEIGHT_RANGE.defaultValue,
  overduePalette: DEFAULT_OVERDUE_PALETTE,
};

const DEBUG_VIEWS = [
  { id: "traces", icon: Activity },
  { id: "sessions", icon: MessagesSquare },
  { id: "status", icon: ServerCog },
  { id: "config", icon: Settings2 },
] as const satisfies ReadonlyArray<{ id: DebugView; icon: typeof Activity }>;

export function App() {
  const [section, setSection] = useState<AppSection>("home");
  const [view, setView] = useState<DebugView>("traces");
  const [preferences, setPreferences, preferencesError] = useSharedPreferences(loadCalendarPreferences, normalizeCalendarPreferences);

  useEffect(() => {
    const root = document.getElementById("root");
    if (root) return installDesktopBottomInset(root, preferences.desktopBottomExtra);
  }, [preferences.desktopBottomExtra]);

  return (
    <div className="shell">
      <nav className="app-rail" aria-label={CALENDAR_MESSAGES.primaryNavigation}>
        <button title={CALENDAR_MESSAGES.home} className={section === "home" ? "active" : ""} onClick={() => setSection("home")}>
          <CalendarDays size={18} aria-hidden="true" />
          <span>{CALENDAR_MESSAGES.home}</span>
        </button>
        <button title={CALENDAR_MESSAGES.settings} className={section === "settings" ? "active" : ""} onClick={() => setSection("settings")}>
          <Settings size={18} aria-hidden="true" />
          <span>{CALENDAR_MESSAGES.settings}</span>
        </button>
        <button title={CALENDAR_MESSAGES.debug} className={section === "debug" ? "active" : ""} onClick={() => setSection("debug")}>
          <Bug size={18} aria-hidden="true" />
          <span>{CALENDAR_MESSAGES.debug}</span>
        </button>
      </nav>

      <div className="app-stage">
        {preferencesError && <div className="inline-error" role="status">{preferencesError === "migration" ? CALENDAR_MESSAGES.preferencesMigration : CALENDAR_MESSAGES.preferencesFailed}</div>}
        {section === "home" ? (
          <HomePage active preferences={preferences} onPanelWidthChange={dailyPanelWidth => setPreferences(previous => ({ ...previous, dailyPanelWidth }))} />
        ) : section === "settings" ? (
          <SettingsPage
            preferences={preferences}
            defaultPreferences={DEFAULT_CALENDAR_PREFERENCES}
            onChange={setPreferences}
          />
        ) : (
          <div className="debug-shell">
            <header className="debug-heading"><h1>{CALENDAR_MESSAGES.debug}</h1></header>
            <nav className="top-nav" aria-label={CALENDAR_MESSAGES.debugNavigation}>
              {DEBUG_VIEWS.map(({ id, icon: Icon }) => (
                <button key={id} aria-current={view === id ? "page" : undefined} className={view === id ? "active" : ""} onClick={() => setView(id)}>
                  <Icon size={19} aria-hidden="true" />
                  <span>{viewLabel(id)}</span>
                </button>
              ))}
            </nav>
            <main className="workspace">
              {view === "traces" && <TracePage active />}
              {view === "sessions" && <SessionsPage active />}
              {view === "status" && <StatusPage active />}
              {view === "config" && <ConfigPage active />}
            </main>
          </div>
        )}
      </div>
    </div>
  );
}

function loadCalendarPreferences(): CalendarPreferences {
  try {
    if ((window as Window & { chrome?: { webview?: unknown } }).chrome?.webview) return DEFAULT_CALENDAR_PREFERENCES;
    const stored = JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "{}") as Partial<CalendarPreferences>;
    stored.dailyPanelWidth = Number(localStorage.getItem("calendar-daily-panel-width-v2")) || 340;
    if (localStorage.getItem(OVERDUE_PALETTE_VERSION_KEY) !== String(OVERDUE_PALETTE_VERSION)) stored.overduePalette = DEFAULT_OVERDUE_PALETTE;
    return normalizeCalendarPreferences(stored);
  } catch { return DEFAULT_CALENDAR_PREFERENCES; }
}

function normalizeCalendarPreferences(stored: Partial<CalendarPreferences>): CalendarPreferences {
    return {
      dailyPanelWidth: Math.round(clampNumber(stored.dailyPanelWidth, 300, 10000, 340)),
      pastDays: Math.round(clampNumber(stored.pastDays, SCHEDULE_TRACK_MIN_DAYS, SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_RADIUS_DAYS)),
      futureDays: Math.round(clampNumber(stored.futureDays, SCHEDULE_TRACK_MIN_DAYS, SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_RADIUS_DAYS)),
      soundEnabled: typeof stored.soundEnabled === "boolean" ? stored.soundEnabled : DEFAULT_CALENDAR_PREFERENCES.soundEnabled,
      soundVolume: clampNumber(stored.soundVolume, 0, 100, DEFAULT_CALENDAR_PREFERENCES.soundVolume),
      soundTone: isSoundTone(stored.soundTone) ? stored.soundTone : DEFAULT_CALENDAR_PREFERENCES.soundTone,
      dampingStrength: clampNumber(stored.dampingStrength, 50, 200, DEFAULT_CALENDAR_PREFERENCES.dampingStrength),
      showCancelled: typeof stored.showCancelled === "boolean" ? stored.showCancelled : DEFAULT_CALENDAR_PREFERENCES.showCancelled,
      desktopBottomExtra: normalizeDesktopBottomExtra(stored.desktopBottomExtra),
      occurrenceFontSize: clampFontSetting(stored.occurrenceFontSize, OCCURRENCE_FONT_SIZE_RANGE),
      occurrenceFontWeight: clampFontSetting(stored.occurrenceFontWeight, OCCURRENCE_FONT_WEIGHT_RANGE),
      dayHeadFontSize: clampFontSetting(stored.dayHeadFontSize, DAY_HEAD_FONT_SIZE_RANGE),
      dayHeadFontWeight: clampFontSetting(stored.dayHeadFontWeight, DAY_HEAD_FONT_WEIGHT_RANGE),
      overduePalette: loadOverduePalette(stored.overduePalette),
    };
}

/** 配色逐字段校验：色相 0~360，饱和与明度 0~100，任何一项不是有限数字就整组回退默认。 */
function loadOverduePalette(stored: unknown): OverduePalette {
  const fallback = DEFAULT_CALENDAR_PREFERENCES.overduePalette;
  if (!stored || typeof stored !== "object") return fallback;
  const candidate = stored as Partial<Record<keyof OverduePalette, unknown>>;
  return {
    surface: loadOverdueHsl(candidate.surface, fallback.surface),
    title: loadOverdueHsl(candidate.title, fallback.title),
  };
}

function loadOverdueHsl(stored: unknown, fallback: OverdueHsl): OverdueHsl {
  if (!stored || typeof stored !== "object") return fallback;
  const candidate = stored as Partial<Record<keyof OverdueHsl, unknown>>;
  return {
    h: clampNumber(candidate.h, 0, 360, fallback.h),
    s: clampNumber(candidate.s, 0, 100, fallback.s),
    l: clampNumber(candidate.l, 0, 100, fallback.l),
  };
}

function clampNumber(value: unknown, minimum: number, maximum: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(maximum, Math.max(minimum, value))
    : fallback;
}

function isSoundTone(value: unknown): value is CalendarSoundTone {
  return value === "soft" || value === "balanced" || value === "crisp";
}
