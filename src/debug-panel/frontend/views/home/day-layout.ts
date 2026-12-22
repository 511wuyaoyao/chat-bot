/** 将四类带时刻的条目投影为像素区间，按同一套分栏规则布置。 */
interface TimedItem {
  title: string;
  timeLabel: string;
  key: string;
  type: "event" | "record" | "task" | "marker";
  startMinutes: number;
  durationMinutes: number;
}

interface Box {
  item: TimedItem;
  key: string;
  top: number;
  bottom: number;
  anchor: number;
  labelTop?: number;
  labelHeight?: number;
}

interface Placement {
  left: number;
  width: number;
  top: number;
  height: number;
  labelOffset?: number;
  hideTime?: boolean;
}

function project(item: TimedItem, height: number, font: number): Box {
  const scale = height / 1440;
  const anchor = item.startMinutes * scale;
  const key = item.key;
  if (item.type === "task" || item.type === "marker") {
    const marker = item.type === "marker";
    const labelHeight = Math.max(18, Math.ceil(font * 1.35));
    const below = anchor + (marker ? 5 : 3);
    const labelTop = below + labelHeight <= height ? below : Math.max(0, anchor - labelHeight - 3);
    return {
      item, key, anchor, labelTop, labelHeight,
      top: Math.min(anchor - (marker ? 2 : 0), labelTop),
      bottom: Math.max(anchor + (marker ? 5 : 3), labelTop + labelHeight),
    };
  }

  // 保留短条目的最小可读高度。靠近日末时整块上移，避免被容器裁断。
  const minimum = Math.max(18, Math.ceil(item.type === "event" ? font * 1.27 * 1.25 + 2 : font * 1.4 + 4));
  const top = Math.max(0, Math.min(anchor, height - minimum));
  const bottom = Math.min(height, Math.max(top + minimum, (item.startMinutes + item.durationMinutes) * scale));
  return { item, key, anchor, top, bottom };
}

const rules = {
  event:  { rank: 0, min: 36, weight: 1, cap: .75 },
  record: { rank: 0, min: 36, weight: 1, cap: .75 },
  task:   { rank: 1, min: 42, weight: .9, cap: .75 },
  marker: { rank: 2, min: 24, weight: .6, cap: .5 },
};

type Measure = (text: string, size: number, weight: number) => number;

function idealWidth(box: Box, font: number, weight: number, measure: Measure): number {
  const { type, title, timeLabel } = box.item;
  const height = box.bottom - box.top;
  if (type === "event" || type === "record") {
    const event = type === "event";
    const size = event ? font * 1.27 : font;
    const bold = event ? Math.max(300, weight - 100) : 400;
    const lines = event ? Math.min(4, Math.max(1, Math.floor((height - 2) / (size * 1.25)))) : 1;
    const text = measure(title, size, bold);
    const padding = event ? 17 : 15;
    // 窄色块允许换行，宽色块还要留出第二行时间。
    const wrapped = Math.ceil(text / lines) + size * (lines > 1 ? .5 : 0);
    if (lines > 1 && wrapped <= size * 6) return padding + wrapped;
    const time = height >= 3 * size ? measure(timeLabel, size * .9, 400) : 0;
    return padding + Math.max(text, time);
  }
  // 时间点优先保证标题，分栏完成后再判断能否同时显示时间。
  return measure(title, font * 1.1, weight) + 11;
}

const intersects = (a: Box, b: Box) => a.top < b.bottom && b.top < a.bottom;
const rank = (box: Box) => rules[box.item.type].rank;

function arrange(group: Box[]): Box[][] {
  const columns: Box[][] = [];
  group.sort((a, b) => rank(a) - rank(b) || a.anchor - b.anchor ||
    b.item.durationMinutes - a.item.durationMinutes || a.key.localeCompare(b.key));
  for (const box of group) {
    // 不允许较低优先级条目填入与它重叠的高优先级条目左侧的空洞。
    let first = 0;
    for (let i = columns.length - 1; i >= 0; i--) {
      if (columns[i].some(other => rank(other) < rank(box) && intersects(other, box))) {
        first = i + 1;
        break;
      }
    }
    while (columns[first]?.some(other => intersects(other, box))) first++;
    (columns[first] ??= []).push(box);
  }
  return columns;
}

function boundaries(columns: Box[][], available: number, font: number, weight: number, measure: Measure): number[] {
  if (columns.length === 1) return [0, 100];
  const demands = columns.map(column => {
    const specs = column.map(box => rules[box.item.type]);
    return {
      min: Math.max(...specs.map(s => s.min)),
      weight: Math.max(...specs.map(s => s.weight)),
      cap: available * Math.max(...specs.map(s => s.cap)),
      ideal: Math.max(...column.map(box => idealWidth(box, font, weight, measure))),
      primary: column.some(box => rank(box) === 0),
    };
  });
  const minimum = demands.reduce((sum, d) => sum + d.min, 0);
  const widths = demands.map(d => d.min * Math.min(1, available / minimum));
  let remaining = Math.max(0, available - minimum);

  // 每轮分配到需求或上限后，将剩余空间交给仍有缺口的列。
  function distribute(content: boolean, primaryOnly: boolean) {
    while (remaining > .01) {
      const gaps = demands.map((d, i) => primaryOnly && !d.primary ? 0 :
        Math.max(0, (content ? Math.min(d.ideal, d.cap) : d.cap) - widths[i]));
      const shares = gaps.map((gap, i) => gap > .01 ? demands[i].weight * (content ? gap : 1) : 0);
      const total = shares.reduce((sum, value) => sum + value, 0);
      if (!total) break;
      const budget = remaining;
      shares.forEach((share, i) => {
        const extra = Math.min(gaps[i], budget * share / total);
        widths[i] += extra;
        remaining -= extra;
      });
    }
  }
  distribute(true, false);
  distribute(false, true);
  distribute(false, false);

  // 吸附相近分界，不能挤破相邻列下限、上限或本来能完整显示的标题。
  const edges = [0];
  let sum = 0;
  for (let i = 0; i < widths.length - 1; i++) {
    sum += widths[i];
    const candidates = [.25, 1/3, .4, .5, .6, 2/3, .75].map(r => r * available);
    const near = candidates.reduce((a, b) => Math.abs(a - sum) < Math.abs(b - sum) ? a : b);
    const fits = (index: number, width: number) => width >= demands[index].min &&
      width <= demands[index].cap && width >= Math.min(demands[index].ideal, widths[index]);
    const snap = Math.abs(near - sum) <= available * .035 &&
      fits(i, near - edges[i]) && fits(i + 1, sum + widths[i + 1] - near);
    edges.push(snap ? near : sum);
  }
  return [...edges.map(edge => 100 * edge / available), 100];
}

export function layoutDay(items: TimedItem[], height: number, font: number, width: number,
  weight: number, measure: Measure): Map<string, Placement> {
  const boxes = items.map(item => project(item, height, font)).sort((a, b) => a.top - b.top);
  const result = new Map<string, Placement>();
  let group: Box[] = [];
  let until = -Infinity;

  function finishGroup() {
    const columns = arrange(group);
    const edges = boundaries(columns, Math.max(1, width), font, weight, measure);
    columns.forEach((column, index) => {
      for (const box of column) {
        let right = index + 1;
        while (right < columns.length && !columns[right].some(other => intersects(other, box))) right++;
        const span = edges[right] - edges[index];
        const hideTime = box.labelTop !== undefined && columns.length > 1 &&
          (width * span / 100 < idealWidth(box, font, weight, measure) +
            measure(box.item.timeLabel, font * .99, weight) + 5);
        result.set(box.key, {
          left: edges[index],
          width: span,
          hideTime,
          top: box.labelTop === undefined ? box.top : box.anchor,
          height: box.labelHeight ?? box.bottom - box.top,
          labelOffset: box.labelTop === undefined ? undefined : box.labelTop - box.anchor,
        });
      }
    });
    group = [];
  }

  for (const box of boxes) {
    if (group.length && box.top >= until) finishGroup();
    group.push(box);
    until = Math.max(until, box.bottom);
  }
  if (group.length) finishGroup();
  return result;
}
