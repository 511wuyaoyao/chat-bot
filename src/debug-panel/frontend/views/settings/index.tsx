/**
 * 日历交互设置页面。
 * 提供齿轮音效、音量、音色和磁力阻尼的即时调整与试听，
 * 以及逾期区配色的两个基准色调整，附三张示意卡的实时预览。
 */

import { useEffect, useRef, useState } from "react";
import { RotateCcw, Volume2, SlidersHorizontal, Type, Palette, Bell } from "lucide-react";
import { CALENDAR_MESSAGES } from "../../../../messages";
import { debugApi } from "../../api";
import { DESKTOP_BOTTOM_EXTRA_MAX } from "../../output";
import { SCHEDULE_TRACK_MAX_DAYS, SCHEDULE_TRACK_MIN_DAYS } from "../../../contracts/output";
import { emitGearClick } from "../../audio/output";
import { ColorPicker } from "../../components/output";
import {
  DAY_HEAD_FONT_SIZE_RANGE,
  DAY_HEAD_FONT_WEIGHT_RANGE,
  OCCURRENCE_FONT_SIZE_RANGE,
  OCCURRENCE_FONT_WEIGHT_RANGE,
  overdueCardVars,
  overdueStackVars,
} from "../../utils/output";
import type { ColorPickerLabels } from "../../components/output";
import type { OverduePalette, OverdueTier } from "../../utils/output";
import type { CalendarPreferences, CalendarSoundTone, ScheduleSettings } from "../../types";

interface SettingsPageProps {
  preferences: CalendarPreferences;
  defaultPreferences: CalendarPreferences;
  onChange: (preferences: CalendarPreferences) => void;
}

const TONES: CalendarSoundTone[] = ["soft", "balanced", "crisp"];

/** 前三项为共享偏好，日程交付单独由后端保存。 */
const SETTINGS_PANELS = [
  { id: "preferences", label: CALENDAR_MESSAGES.settingsPanelPreferences, icon: SlidersHorizontal },
  { id: "type", label: CALENDAR_MESSAGES.fontSettings, icon: Type },
  { id: "palette", label: CALENDAR_MESSAGES.overduePalette, icon: Palette },
  { id: "config", label: CALENDAR_MESSAGES.deliverySettings, icon: Bell },
] as const;

type SettingsPanelId = (typeof SETTINGS_PANELS)[number]["id"];

const COLOR_LABELS: ColorPickerLabels = {
  hue: CALENDAR_MESSAGES.colorHue,
  saturation: CALENDAR_MESSAGES.colorSaturation,
  lightness: CALENDAR_MESSAGES.colorLightness,
};

/** 预览里依次展示的三档：整卡档、标题完整档、标题半露档。切掉档标题不可见，不占位。 */
const PREVIEW_TIERS: OverdueTier[] = ["card", "full", "half"];

export function SettingsPage({ preferences, defaultPreferences, onChange }: SettingsPageProps) {
  const audioContextRef = useRef<AudioContext | null>(null);
  const [activePanel, setActivePanel] = useState<SettingsPanelId>("preferences");
  const [deliverySettings, setDeliverySettings] = useState<ScheduleSettings | null>(null);
  const [windowDraft, setWindowDraft] = useState("");
  const [debounceDraft, setDebounceDraft] = useState("");
  const [deliveryNotice, setDeliveryNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [savingDelivery, setSavingDelivery] = useState(false);

  const applyDeliverySettings = (settings: ScheduleSettings) => {
    setDeliverySettings(settings);
    setWindowDraft(String(settings.deliveryWindowDays));
    setDebounceDraft(String(settings.calendarDebounceMinutes));
  };

  useEffect(() => {
    let cancelled = false;
    debugApi.scheduleSettings()
      .then((settings) => {
        if (!cancelled) applyDeliverySettings(settings);
      })
      .catch((error) => {
        if (!cancelled) {
          setDeliveryNotice({ kind: "error", text: `${CALENDAR_MESSAGES.deliverySettingsLoadFailed}：${String(error)}` });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** 失焦时提交单个交付设置字段；失败会回退到服务端真实值并给出中文原因。 */
  const commitDeliverySetting = async (field: keyof ScheduleSettings, draft: string) => {
    if (!deliverySettings || savingDelivery) return;
    if (draft.trim() === String(deliverySettings[field])) return;
    setSavingDelivery(true);
    try {
      const result = await debugApi.patchScheduleSettings({ [field]: draft.trim() });
      if (result.settings) applyDeliverySettings(result.settings);
      setDeliveryNotice({ kind: "ok", text: CALENDAR_MESSAGES.deliverySettingsSaved });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setDeliveryNotice({ kind: "error", text: CALENDAR_MESSAGES.deliverySettingsFailed(reason) });
      try {
        applyDeliverySettings(await debugApi.scheduleSettings());
      } catch {
        // 读取也失败时保留草稿，让用户看到输入内容与错误提示
      }
    } finally {
      setSavingDelivery(false);
    }
  };

  useEffect(() => () => {
    const context = audioContextRef.current;
    if (context && context.state !== "closed") void context.close();
  }, []);

  const update = <K extends keyof CalendarPreferences>(key: K, value: CalendarPreferences[K]) => {
    onChange({ ...preferences, [key]: value });
  };

  const preview = () => {
    const context = audioContextRef.current ?? new AudioContext();
    audioContextRef.current = context;
    const emit = () => emitGearClick(context, preferences.soundVolume, preferences.soundTone);
    if (context.state === "suspended") void context.resume().then(emit);
    else emit();
  };

  return (
    <main className="settings-page">
      <header className="settings-toolbar">
        <h1>{CALENDAR_MESSAGES.interactionSettings}</h1>
        {activePanel !== "config" && <button title={CALENDAR_MESSAGES.resetSettings} onClick={() => onChange(defaultPreferences)}>
          <RotateCcw size={15} aria-hidden="true" />
          <span>{CALENDAR_MESSAGES.resetSettings}</span>
        </button>}
      </header>

      <div className="settings-body">
        <div className="settings-body-split">
          <nav className="settings-groups" aria-label={CALENDAR_MESSAGES.interactionSettings}>
            {SETTINGS_PANELS.map((panel) => (
              <button
                key={panel.id}
                  aria-current={panel.id === activePanel ? "page" : undefined}
                className={panel.id === activePanel ? "active" : ""}
                onClick={() => setActivePanel(panel.id)}
              >
                  <panel.icon size={19} aria-hidden="true" />{panel.label}
              </button>
            ))}
          </nav>
            <div className="settings-panels" key={activePanel}>
            {activePanel === "preferences" && (
              <>
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h2>{CALENDAR_MESSAGES.calendarRange}</h2>
                    <p>{CALENDAR_MESSAGES.calendarRangeHint}</p>
                  </div>
                  {(["pastDays", "futureDays"] as const).map((key) => (
                    <div className="setting-row" key={key}>
                      <label htmlFor={key}>{key === "pastDays" ? CALENDAR_MESSAGES.calendarPastDays : CALENDAR_MESSAGES.calendarFutureDays}</label>
                      <div className="range-control">
                        <input id={key} type="range" min={SCHEDULE_TRACK_MIN_DAYS} max={SCHEDULE_TRACK_MAX_DAYS} step="1"
                          value={preferences[key]} onChange={(event) => update(key, Number(event.target.value))} />
                        <output htmlFor={key}>{CALENDAR_MESSAGES.calendarDaysValue(preferences[key])}</output>
                      </div>
                    </div>
                  ))}
                </section>
                <section className="settings-section">
                  <div className="setting-row">
                    <label htmlFor="desktop-bottom-extra">{CALENDAR_MESSAGES.desktopBottomExtra}</label>
                    <div className="range-control">
                      <input
                        id="desktop-bottom-extra"
                        type="range"
                        min="0"
                        max={DESKTOP_BOTTOM_EXTRA_MAX}
                        step="1"
                        value={preferences.desktopBottomExtra}
                        onChange={(event) => update("desktopBottomExtra", Number(event.target.value))}
                      />
                      <output htmlFor="desktop-bottom-extra">{preferences.desktopBottomExtra}px</output>
                    </div>
                  </div>
                </section>
                <section className="settings-section">
                  <div className="setting-row">
                    <label htmlFor="gear-sound">{CALENDAR_MESSAGES.gearSound}</label>
                    <input
                      id="gear-sound"
                      type="checkbox"
                      checked={preferences.soundEnabled}
                      onChange={(event) => update("soundEnabled", event.target.checked)}
                    />
                  </div>
                  <div className="setting-row">
                    <label htmlFor="sound-volume">{CALENDAR_MESSAGES.soundVolume}</label>
                    <div className="range-control">
                      <input
                        id="sound-volume"
                        type="range"
                        min="0"
                        max="100"
                        step="1"
                        value={preferences.soundVolume}
                        disabled={!preferences.soundEnabled}
                        onChange={(event) => update("soundVolume", Number(event.target.value))}
                      />
                      <output htmlFor="sound-volume">{preferences.soundVolume}%</output>
                    </div>
                  </div>
                  <div className="setting-row">
                    <span>{CALENDAR_MESSAGES.soundTone}</span>
                    <div className="setting-actions">
                      <div className="segmented-control">
                        {TONES.map((tone) => (
                          <button
                            key={tone}
                            className={preferences.soundTone === tone ? "active" : ""}
                            disabled={!preferences.soundEnabled}
                            onClick={() => update("soundTone", tone)}
                          >
                            {toneLabel(tone)}
                          </button>
                        ))}
                      </div>
                      <button className="preview-button" disabled={!preferences.soundEnabled || preferences.soundVolume === 0} onClick={preview}>
                        <Volume2 size={15} aria-hidden="true" />
                        <span>{CALENDAR_MESSAGES.previewSound}</span>
                      </button>
                    </div>
                  </div>
                </section>

                <section className="settings-section">
                  <div className="setting-row">
                    <label htmlFor="show-cancelled">{CALENDAR_MESSAGES.showCancelled}</label>
                    <input
                      id="show-cancelled"
                      type="checkbox"
                      checked={preferences.showCancelled}
                      onChange={(event) => update("showCancelled", event.target.checked)}
                    />
                  </div>
                </section>

                <section className="settings-section">
                  <div className="setting-row">
                    <label htmlFor="damping-strength">{CALENDAR_MESSAGES.dampingStrength}</label>
                    <div className="range-control">
                      <input
                        id="damping-strength"
                        type="range"
                        min="50"
                        max="200"
                        step="5"
                        value={preferences.dampingStrength}
                        onChange={(event) => update("dampingStrength", Number(event.target.value))}
                      />
                      <output htmlFor="damping-strength">{preferences.dampingStrength}%</output>
                    </div>
                  </div>
                </section>

              </>
            )}
            {activePanel === "type" && (
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h2>{CALENDAR_MESSAGES.fontSettings}</h2>
                    <p>{CALENDAR_MESSAGES.fontSettingsHint}</p>
                  </div>
                  <div className="setting-row">
                    <label htmlFor="occurrence-font-size">{CALENDAR_MESSAGES.occurrenceFontSize}</label>
                    <div className="range-control">
                      <input
                        id="occurrence-font-size"
                        type="range"
                        min={OCCURRENCE_FONT_SIZE_RANGE.min}
                        max={OCCURRENCE_FONT_SIZE_RANGE.max}
                        step={OCCURRENCE_FONT_SIZE_RANGE.step}
                        value={preferences.occurrenceFontSize}
                        onChange={(event) => update("occurrenceFontSize", Number(event.target.value))}
                      />
                      <output htmlFor="occurrence-font-size">{preferences.occurrenceFontSize}px</output>
                    </div>
                  </div>
                  <div className="setting-row">
                    <label htmlFor="occurrence-font-weight">{CALENDAR_MESSAGES.occurrenceFontWeight}</label>
                    <div className="range-control">
                      <input
                        id="occurrence-font-weight"
                        type="range"
                        min={OCCURRENCE_FONT_WEIGHT_RANGE.min}
                        max={OCCURRENCE_FONT_WEIGHT_RANGE.max}
                        step={OCCURRENCE_FONT_WEIGHT_RANGE.step}
                        value={preferences.occurrenceFontWeight}
                        onChange={(event) => update("occurrenceFontWeight", Number(event.target.value))}
                      />
                      <output htmlFor="occurrence-font-weight">{preferences.occurrenceFontWeight}</output>
                    </div>
                  </div>
                  <div className="setting-row">
                    <label htmlFor="day-head-font-size">{CALENDAR_MESSAGES.dayHeadFontSize}</label>
                    <div className="range-control">
                      <input
                        id="day-head-font-size"
                        type="range"
                        min={DAY_HEAD_FONT_SIZE_RANGE.min}
                        max={DAY_HEAD_FONT_SIZE_RANGE.max}
                        step={DAY_HEAD_FONT_SIZE_RANGE.step}
                        value={preferences.dayHeadFontSize}
                        onChange={(event) => update("dayHeadFontSize", Number(event.target.value))}
                      />
                      <output htmlFor="day-head-font-size">{preferences.dayHeadFontSize}px</output>
                    </div>
                  </div>
                  <div className="setting-row">
                    <label htmlFor="day-head-font-weight">{CALENDAR_MESSAGES.dayHeadFontWeight}</label>
                    <div className="range-control">
                      <input
                        id="day-head-font-weight"
                        type="range"
                        min={DAY_HEAD_FONT_WEIGHT_RANGE.min}
                        max={DAY_HEAD_FONT_WEIGHT_RANGE.max}
                        step={DAY_HEAD_FONT_WEIGHT_RANGE.step}
                        value={preferences.dayHeadFontWeight}
                        onChange={(event) => update("dayHeadFontWeight", Number(event.target.value))}
                      />
                      <output htmlFor="day-head-font-weight">{preferences.dayHeadFontWeight}</output>
                    </div>
                  </div>
                </section>

            )}
            {activePanel === "palette" && (
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h2>{CALENDAR_MESSAGES.overduePalette}</h2>
                    <p>{CALENDAR_MESSAGES.overduePaletteHint}</p>
                  </div>
                  <div className="setting-row">
                    <span id="overdue-surface-label">{CALENDAR_MESSAGES.overduePaletteSurface}</span>
                    <ColorPicker
                      id="overdue-surface"
                      label={CALENDAR_MESSAGES.overduePaletteSurface}
                      labels={COLOR_LABELS}
                      value={preferences.overduePalette.surface}
                      onChange={(surface) => update("overduePalette", { ...preferences.overduePalette, surface })}
                    />
                  </div>
                  <div className="setting-row">
                    <span id="overdue-title-label">{CALENDAR_MESSAGES.overduePaletteTitle}</span>
                    <ColorPicker
                      id="overdue-title"
                      label={CALENDAR_MESSAGES.overduePaletteTitle}
                      labels={COLOR_LABELS}
                      value={preferences.overduePalette.title}
                      onChange={(title) => update("overduePalette", { ...preferences.overduePalette, title })}
                    />
                  </div>
                  <div className="setting-row">
                    <span>{CALENDAR_MESSAGES.overduePalettePreview}</span>
                    <OverduePalettePreview palette={preferences.overduePalette} />
                  </div>
                </section>
            )}
            {activePanel === "config" && (
              <>
                {/* 交付设置保存在后端 data/delivery-settings.json，不走 CalendarPreferences，也不进 Debug Config 页 */}
                <section className="settings-section">
                  <div className="settings-section-head">
                    <h2>{CALENDAR_MESSAGES.deliverySettings}</h2>
                    <p>{CALENDAR_MESSAGES.deliveryWindowHint}</p>
                  </div>
                  <div className="setting-row">
                    <label htmlFor="delivery-window">{CALENDAR_MESSAGES.deliveryWindowDays}</label>
                    <input
                      id="delivery-window"
                      type="number"
                      min={1}
                      max={365}
                      value={windowDraft}
                      disabled={!deliverySettings || savingDelivery}
                      onChange={(event) => setWindowDraft(event.target.value)}
                      onBlur={() => void commitDeliverySetting("deliveryWindowDays", windowDraft)}
                    />
                  </div>
                  <p className="settings-hint">{CALENDAR_MESSAGES.deliveryScanHint}</p>
                  <div className="setting-row">
                    <label htmlFor="calendar-debounce">{CALENDAR_MESSAGES.calendarDebounce}</label>
                    <input id="calendar-debounce" type="number" min={1} max={1440} value={debounceDraft}
                      disabled={!deliverySettings || savingDelivery} onChange={event => setDebounceDraft(event.target.value)}
                      onBlur={() => void commitDeliverySetting("calendarDebounceMinutes", debounceDraft)} />
                  </div>
                  <p className="settings-hint">{CALENDAR_MESSAGES.calendarDebounceHint}</p>
                  {deliveryNotice && (
                    <p className={deliveryNotice.kind === "ok" ? "settings-notice ok" : "settings-notice error"}>
                      {deliveryNotice.text}
                    </p>
                  )}
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

/** 用真实卡片类名渲染三档示意卡，调色时不必切回首页就能看出档位阶梯有没有被调没。 */
function OverduePalettePreview({ palette }: { palette: OverduePalette }) {
  return (
    <div className="overdue-preview" style={overdueStackVars(palette)}>
      {PREVIEW_TIERS.map((tier, index) => (
        <article
          key={tier}
          className="overdue-row urgency-border-normal"
          style={overdueCardVars(tier, palette)}
        >
          <span className="overdue-index">{index + 1}</span>
          <div className="overdue-copy">
            <strong>{CALENDAR_MESSAGES.overduePreviewSamples[index]}</strong>
            <div className="overdue-meta">
              <span>{CALENDAR_MESSAGES.overdueFrom(CALENDAR_MESSAGES.yesterday)}</span>
              <span>{CALENDAR_MESSAGES.task}</span>
            </div>
          </div>
        </article>
      ))}
      <p className="overdue-preview-note">{CALENDAR_MESSAGES.overduePreviewNote}</p>
    </div>
  );
}

function toneLabel(tone: CalendarSoundTone): string {
  if (tone === "soft") return CALENDAR_MESSAGES.toneSoft;
  if (tone === "crisp") return CALENDAR_MESSAGES.toneCrisp;
  return CALENDAR_MESSAGES.toneBalanced;
}
