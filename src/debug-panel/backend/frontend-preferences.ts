// 将前端偏好统一保存在项目 data 目录，按字段合并并原子替换文件。
import fs from "node:fs";
import path from "node:path";
import type { FrontendPreferenceSnapshot } from "../contracts/output";

const ranges: Record<string, [number, number]> = {
  pastDays: [3, 60], futureDays: [3, 60], soundVolume: [0, 100], dampingStrength: [50, 200],
  desktopBottomExtra: [0, 400], occurrenceFontSize: [8, 20], occurrenceFontWeight: [300, 900],
  dayHeadFontSize: [10, 24], dayHeadFontWeight: [300, 900], dailyPanelWidth: [300, 10000],
};

export function validateFrontendPreferences(values: unknown): Record<string, unknown> {
  if (!values || typeof values !== "object" || Array.isArray(values)) throw new TypeError("Invalid preferences");
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (Object.hasOwn(ranges, key)) {
      const [min, max] = ranges[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new TypeError(key);
    } else if (key === "soundEnabled" || key === "showCancelled") {
      if (typeof value !== "boolean") throw new TypeError(key);
    } else if (key === "soundTone") {
      if (!["soft", "balanced", "crisp"].includes(String(value))) throw new TypeError(key);
    } else if (key === "overduePalette") {
      const palette = value as Record<string, Record<string, number>> | null;
      for (const group of ["surface", "title"]) {
        for (const [channel, max] of [["h", 360], ["s", 100], ["l", 100]] as const) {
          const number = palette?.[group]?.[channel];
          if (typeof number !== "number" || !Number.isFinite(number) || number < 0 || number > max) throw new TypeError(key);
        }
      }
      result[key] = Object.fromEntries(["surface", "title"].map(group => [group,
        Object.fromEntries(["h", "s", "l"].map(channel => [channel, palette![group][channel]]))]));
      continue;
    } else throw new TypeError(key);
    result[key] = value;
  }
  return result;
}

export function createFrontendPreferenceStore(filename: string) {
  const read = (): FrontendPreferenceSnapshot => {
    try {
      return { values: validateFrontendPreferences(JSON.parse(fs.readFileSync(filename, "utf8")).values) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { values: null };
      throw error;
    }
  };
  return {
    read,
    update(values: unknown, initialize = false) {
      const patch = validateFrontendPreferences(values);
      const current = read();
      if (initialize && current.values) return current;
      // 只允许普通网页初始化；尚未迁移时不接受桌面端的局部保存。
      if (!initialize && !current.values) throw new TypeError("Preferences not initialized");
      const next = { values: { ...current.values, ...patch } };
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      const temporary = filename + ".tmp";
      try {
        fs.writeFileSync(temporary, JSON.stringify(next, null, 2) + "\n", "utf8");
        fs.renameSync(temporary, filename);
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
      return next;
    },
  };
}
