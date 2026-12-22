/**
 * 逾期区的视觉参数：配色派生规则、按档位递减的标题字重、以及标题与间距的垂直几何。
 *
 * 整套配色由一个「背景组」基准色和一个「字体组」基准色派生，设置页只暴露这两个基准色
 * 的完整 HSL，组内各角色按固定关系跟随。默认值采用暖灰背景与亮灰文字，警示黄色作为
 * 独立的固定语义色。首页渲染与设置页预览共用本模块，不各自实现一份。
 */

import type { CSSProperties } from "react";

/** 一个完整 HSL 颜色。色相 0~360，饱和与明度 0~100。 */
export interface OverdueHsl {
  h: number;
  s: number;
  l: number;
}

/**
 * 逾期区配色的两个基准色。
 * - surface：背景组，卡片与区块的底色，其余背景角色由它派生。
 * - title：字体组，整卡档标题色，其余标题档位与墨色由它派生。
 */
export interface OverduePalette {
  surface: OverdueHsl;
  title: OverdueHsl;
}

/** 逾期卡片的可见度档位，由 views/home 按卡片位置决定。 */
export type OverdueTier = "card" | "full" | "half" | "cut";

export const DEFAULT_OVERDUE_PALETTE: OverduePalette = {
  surface: { h: 45, s: 5, l: 27 },
  title: { h: 45, s: 12, l: 88 },
};

/** 主字体基准字号。序号圆标直径与它同宽，两者因此天然对齐。 */
export const OVERDUE_TITLE_FONT_SIZE = 25.27;
export const OVERDUE_TITLE_LINE_HEIGHT = 1.02;
/** 标题上沿到卡片外沿的距离，同时也是副字体下沿到卡片外沿的距离；标题到副标题取其一半。 */
export const OVERDUE_VERTICAL_GAP = 13.5;

/** 单行标题的行高，半露档按它的一半切。 */
export const OVERDUE_TITLE_LINE = OVERDUE_TITLE_FONT_SIZE * OVERDUE_TITLE_LINE_HEIGHT;

/**
 * 标题字重按档位递减，整卡档最重、其余两档同为一档。
 *
 * 标题单独指定 sans-serif 字族（见 styles.css 中 .overdue-copy strong 的说明），它在
 * 本机解析到带字重轴的中文字形，可用字面为 300 / 350 / 400 / 500 / 600~700 / 800~900
 * 六档。整卡档的 700 与后两档的 600 落在同一个字面里，实测渲染出的笔画完全一致，
 * 所以现在层次实际只由颜色表达、字重不参与区分。
 */
export const OVERDUE_TITLE_WEIGHT_FULL = "700";
export const OVERDUE_TITLE_WEIGHT: Record<OverdueTier, string> = {
  card: OVERDUE_TITLE_WEIGHT_FULL,
  full: "600",
  half: "600",
  cut: "600",
};

/**
 * 派生出的全部颜色。tier 下每个档位一项，切掉档与半露档同色。
 *
 * 背景组用**比值**派生中性边线。字体组按基准饱和度的 25% / 60% / 100% 向下递增，
 * 明度则按剩余空间的 52% / 28% / 0% 向下递减，保证第 0 档最亮、最中性、最易读。
 */
export interface ResolvedOverduePalette {
  surface: string;
  edge: string;
  ink: string;
  warning: string;
  warningSoft: string;
  activeTitle: string;
  tier: Record<OverdueTier, string>;
}

const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
const round = (value: number) => Math.round(value * 100) / 100;
const hsl = (h: number, s: number, l: number) => `hsl(${round(h)} ${round(clamp(s, 0, 100))}% ${round(clamp(l, 0, 100))}%)`;

export function resolveOverduePalette(palette: OverduePalette): ResolvedOverduePalette {
  const { surface, title } = palette;
  const ladder = (saturationRatio: number, lightnessRatio: number) =>
    hsl(title.h, title.s * saturationRatio, title.l + (100 - title.l) * lightnessRatio);
  return {
    surface: hsl(surface.h, surface.s, surface.l),
    edge: hsl(surface.h, surface.s - 4, surface.l * 0.55),
    // 墨色读作黑，只跟随字体组的色相，避免异色相下显得发脏
    ink: hsl(title.h, 24, 7),
    // 黄色是固定的警示语义色，只占据标记和细边，不随背景组铺满大面积
    warning: hsl(44, 78, 58),
    warningSoft: hsl(44, 42, 26),
    activeTitle: ladder(0.25, 0.52),
    tier: {
      card: ladder(0.25, 0.52),
      full: ladder(0.6, 0.28),
      half: ladder(1, 0),
      cut: ladder(1, 0),
    },
  };
}

/** 整叠逾期卡片共用的容器变量：垂直几何 + 全部背景角色。名义上是自定义属性，所以要绕开 CSSProperties 的索引签名。 */
export function overdueStackVars(palette: OverduePalette): CSSProperties {
  const resolved = resolveOverduePalette(palette);
  return {
    "--overdue-title-size": `${OVERDUE_TITLE_FONT_SIZE}px`,
    "--overdue-gap": `${OVERDUE_VERTICAL_GAP}px`,
    "--overdue-surface": resolved.surface,
    "--overdue-edge": resolved.edge,
    "--overdue-ink": resolved.ink,
    "--overdue-warning": resolved.warning,
    "--overdue-warning-soft": resolved.warningSoft,
    "--overdue-title-color-full": resolved.activeTitle,
    "--overdue-title-weight-full": OVERDUE_TITLE_WEIGHT_FULL,
  } as CSSProperties;
}

/** 单张卡片的变量：标题色按档位取，字重同档位。悬停与键盘聚焦时统一回到最高可读档，由 CSS 负责。 */
export function overdueCardVars(tier: OverdueTier, palette: OverduePalette): CSSProperties {
  const resolved = resolveOverduePalette(palette);
  return {
    "--overdue-title-color": resolved.tier[tier],
    "--overdue-title-weight": OVERDUE_TITLE_WEIGHT[tier],
  } as CSSProperties;
}
