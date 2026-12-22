/**
 * 合成周历跨越日期齿位时的短促机械点击声。
 */

import type { CalendarSoundTone } from "../types";

const TONE_SCALE: Record<CalendarSoundTone, number> = {
  soft: 0.82,
  balanced: 1,
  crisp: 1.2,
};

export function emitGearClick(context: AudioContext, volume: number, tone: CalendarSoundTone): void {
  const now = context.currentTime;
  const scale = TONE_SCALE[tone];
  const peakGain = 0.14 * clamp(volume, 0, 100) / 100;
  const gain = context.createGain();
  const primary = context.createOscillator();
  const tooth = context.createOscillator();

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peakGain), now + 0.0015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);
  primary.type = "triangle";
  primary.frequency.setValueAtTime(980 * scale, now);
  primary.frequency.exponentialRampToValueAtTime(520 * scale, now + 0.026);
  tooth.type = "square";
  tooth.frequency.setValueAtTime(2100 * scale, now);
  tooth.frequency.exponentialRampToValueAtTime(1250 * scale, now + 0.009);
  primary.connect(gain);
  tooth.connect(gain);
  gain.connect(context.destination);
  primary.start(now);
  tooth.start(now);
  primary.stop(now + 0.034);
  tooth.stop(now + 0.011);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}
