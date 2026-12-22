/**
 * 完整 HSL 取色控件：色相环 + 饱和度滑块 + 明度滑块。
 *
 * 纯受控组件，值由调用方持有；不请求后端、不持有页面状态。
 * 色相环支持指针拖拽与键盘（方向键 ±1，Shift ±10，Home/End 到两端）。
 */

import { useRef, useState } from "react";

/** 与 utils/overdue-palette 的 OverdueHsl 同构，这里单独声明以免组件依赖具体业务模块。 */
export interface ColorHsl {
  h: number;
  s: number;
  l: number;
}

export interface ColorPickerLabels {
  hue: string;
  saturation: string;
  lightness: string;
}

export interface ColorPickerProps {
  id: string;
  /** 控件整体名称，用于色相环的无障碍标签。 */
  label: string;
  labels: ColorPickerLabels;
  value: ColorHsl;
  onChange: (value: ColorHsl) => void;
}

/** 把任意角度折算到 [0, 360)。 */
function normalizeHue(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

export function ColorPicker({ id, label, labels, value, onChange }: ColorPickerProps) {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const hue = Math.round(value.h);
  const saturation = Math.round(value.s);
  const lightness = Math.round(value.l);

  /** 指针位置换算成色相：从圆心指向指针的向量，正上方为 0°、顺时针递增。 */
  const hueFromPointer = (clientX: number, clientY: number): number | null => {
    const ring = ringRef.current;
    if (!ring) return null;
    const rect = ring.getBoundingClientRect();
    const dx = clientX - (rect.left + rect.width / 2);
    const dy = clientY - (rect.top + rect.height / 2);
    return normalizeHue((Math.atan2(dx, -dy) * 180) / Math.PI);
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const next = hueFromPointer(event.clientX, event.clientY);
    if (next === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    onChange({ ...value, h: next });
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    const next = hueFromPointer(event.clientX, event.clientY);
    if (next !== null) onChange({ ...value, h: next });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") onChange({ ...value, h: normalizeHue(hue + step) });
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") onChange({ ...value, h: normalizeHue(hue - step) });
    else if (event.key === "Home") onChange({ ...value, h: 0 });
    else if (event.key === "End") onChange({ ...value, h: 359 });
    else return;
    event.preventDefault();
  };

  return (
    <div className="color-picker">
      <div
        id={id}
        ref={ringRef}
        className={`color-ring${dragging ? " dragging" : ""}`}
        role="slider"
        tabIndex={0}
        aria-label={`${label} ${labels.hue}`}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={hue}
        aria-valuetext={`${hue}°`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
      >
        {/* 环带单独一层：遮罩会作用于整棵子树，套在最外层会把中心色块一起挖掉 */}
        <span className="color-ring-band" />
        <span className="color-ring-hand" style={{ transform: `rotate(${value.h}deg)` }}>
          <span className="color-ring-knob" />
        </span>
        <span className="color-ring-core" style={{ background: `hsl(${hue} ${saturation}% ${lightness}%)` }} />
      </div>

      <div className="color-picker-sliders">
        <div className="range-control">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={saturation}
            aria-label={labels.saturation}
            className="color-slider"
            style={{ background: `linear-gradient(to right, hsl(${hue} 0% ${lightness}%), hsl(${hue} 100% ${lightness}%))` }}
            onChange={(event) => onChange({ ...value, s: Number(event.target.value) })}
          />
          <output>{saturation}%</output>
        </div>
        <div className="range-control">
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={lightness}
            aria-label={labels.lightness}
            className="color-slider"
            style={{
              background: `linear-gradient(to right, hsl(${hue} ${saturation}% 0%), hsl(${hue} ${saturation}% 50%), hsl(${hue} ${saturation}% 100%))`,
            }}
            onChange={(event) => onChange({ ...value, l: Number(event.target.value) })}
          />
          <output>{lightness}%</output>
        </div>
        <p className="color-readout">{`hsl(${hue} ${saturation}% ${lightness}%)`}</p>
      </div>
    </div>
  );
}
