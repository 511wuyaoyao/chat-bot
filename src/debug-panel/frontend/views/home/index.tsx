/**
 * Home 周历主界面。
 * 在可调的前后日期轨道中展示 7 天视窗，并按整天宽度吸附滑动。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChartColumnIncreasing,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  ClockArrowUp,
  Circle,
} from "lucide-react";
import { CALENDAR_MESSAGES } from "../../../../messages";
import { emitGearClick } from "../../audio/output";
import { debugApi } from "../../api";
import { itemPopupPlacement } from "./popup-placement";
import { layoutDay } from "./day-layout";
import { expandRecordOccurrences } from "./record-occurrences";
import { StatisticsSummary, StatisticsView } from "./statistics-view";
import { expandDisplayOccurrences, isOccurrenceOverdue } from "../../../../utils/schedule-parser/output";
import { overdueStackVars } from "../../utils/output";
import type {
  CalendarPreferences,
  ScheduleDeliveryItem,
  ScheduleSnapshot,
  ScheduleRecordItem,
  ScheduleTimeRule,
  ScheduleUrgency,
  StatisticsSnapshot,
} from "../../types";

/** 可展开为日历实例的宿主；Marker 没有状态，因此 status 可选。 */
interface OccurrenceSource {
  id: string;
  title: string;
  description?: string;
  location?: string;
  timeRules: ScheduleTimeRule[];
  urgency: ScheduleUrgency;
  status?: string;
  updatedAt?: string;
}

type ScheduleOccurrenceType = "event" | "task" | "marker";
type OccurrenceType = ScheduleOccurrenceType | "record";

interface CalendarOccurrence {
  key: string;
  sourceId: string;
  type: OccurrenceType;
  dateKey: string;
  title: string;
  timeLabel: string;
  /** 该实例是否带具体时刻；date-only（如日期标记）为 false。 */
  hasTime: boolean;
  startMinutes: number;
  durationMinutes: number;
  isPast: boolean;
  /** Record 没有紧急程度。 */
  urgency?: ScheduleUrgency;
  /** Marker 没有状态，此字段为空。 */
  status?: string;
  description?: string;
  location?: string;
  detailTimeLabel?: string;
  evidence?: string;
  origin?: ScheduleRecordItem["origin"];
  category?: ScheduleRecordItem["category"];
  verificationStatus?: ScheduleRecordItem["verificationStatus"];
  timeAccuracy?: ScheduleRecordItem["timeAccuracy"];
  /** 对应终极提醒的 id；没有生成交付的实例为空。 */
  deliveryId?: string;
  /** 对应终极提醒的状态；已完成为「已完成」。 */
  deliveryStatus?: string;
  recurring?: boolean;
  movedFrom?: string;
  plannedAt?: string;
  timeAccuracyLabel?: string;
}

interface DragState {
  pointerId: number;
  startX: number;
  startScrollLeft: number;
  lastNotchOffset: number;
  moved: boolean;
}

interface PanelDragState {
  pointerId: number;
  startX: number;
  startWidth: number;
}


const VISIBLE_DAY_COUNT = 7;
const DAY_SHARE = .04;
const DEFAULT_PANEL_WIDTH = 340;
const MIN_PANEL_WIDTH = 300;
const MAX_PANEL_RATIO = 0.5;
const MIN_CALENDAR_WIDTH = 560;
const PANEL_DIVIDER_WIDTH = 9;
const FALLBACK_CONTAINER_WIDTH = 1200;
const OVERDUE_EXIT_WAIT_MS = 180;

export function HomePage({ active, preferences, onPanelWidthChange }: { active: boolean; preferences: CalendarPreferences; onPanelWidthChange: (width: number) => void }) {
  const [today, setToday] = useState(() => new Date());
  const todayKey = localDateKey(today);
  const [sidebar, setSidebar] = useState(() => window.innerWidth > 900);
  const [layers, setLayers] = useState({ event: true, task: true, marker: false, record: true });
  const [month, setMonth] = useState<Date | null>(null);
  const [clock, setClock] = useState(today);
  const initialStart = (day: Date) => clampOffset(preferences.pastDays - day.getDay(),
    preferences.pastDays + preferences.futureDays + 1) - preferences.pastDays;
  const [requestedStart, setTarget] = useState<number | null>(null);
  const [previewStart, setPreviewStart] = useState<number | null>(null);
  const miniDrag = useRef<{
    id: number; x: number; y: number; grabbed: number; start: number; current: number; moved: boolean;
  } | null>(null);
  const ignoreMiniClick = useRef(false);
  const committed = requestedStart ?? initialStart(today);
  // 拖动时只更新可见轨道，释放后再按最终范围请求交付数据。
  const queryPast = Math.max(preferences.pastDays, -committed);
  const queryFuture = Math.max(preferences.futureDays, committed + 6);
  // 拖动期间一次性覆盖月历的六行及两端余量，避免逐格增删日期列。
  const past = previewStart === null ? queryPast : Math.max(queryPast, Math.min(60, 6 - previewStart));
  const future = previewStart === null ? queryFuture : Math.max(queryFuture, Math.min(60, previewStart + 47));
  const trackDayCount = past + future + 1;
  const defaultOffset = clampOffset(past - today.getDay(), trackDayCount);
  const days = useMemo(() => slidingDays(today, past, future), [today, past, future]);
  const [offset, setVisibleOffset] = useState(defaultOffset);
  const first = days[clampOffset(offset, trackDayCount)];
  const last = days[clampOffset(offset, trackDayCount) + 6];
  // 以首日所在月兜底，避免跨月选区的前几天落在月历首行之外。
  const todayVisible = todayKey >= localDateKey(first) && todayKey <= localDateKey(last);
  const preferredMonth = todayVisible
    ? today : days[clampOffset(offset, trackDayCount) + 3];
  const preferredStart = new Date(preferredMonth.getFullYear(), preferredMonth.getMonth(), 1);
  preferredStart.setDate(1 - preferredStart.getDay());
  const miniMonth = month ?? (first < preferredStart ? first : preferredMonth);
  const monthStart = new Date(miniMonth.getFullYear(), miniMonth.getMonth(), 1);
  const monthDays = slidingDays(monthStart, monthStart.getDay(), 41 - monthStart.getDay());
  const dateDelta = (d: Date) => Math.round((d.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
  const m = CALENDAR_MESSAGES;
  const windowOffsetRef = useRef(defaultOffset);
  useLayoutEffect(() => {
    miniDrag.current = null;
    setPreviewStart(null);
    setTarget(null);
    windowOffsetRef.current = preferences.pastDays + initialStart(today);
    setVisibleOffset(windowOffsetRef.current);
    setMonth(null);
  }, [preferences.pastDays, preferences.futureDays]);
  const [snapshot, setSnapshot] = useState<ScheduleSnapshot | null>(null);
  const [statisticsOpen, setStatisticsOpen] = useState(false);
  const [statistics, setStatistics] = useState<StatisticsSnapshot | null>(null);
  const [statisticsLoading, setStatisticsLoading] = useState(false);
  const [statisticsError, setStatisticsError] = useState<string | null>(null);
  const [personId, setPersonId] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [completingKey, setCompletingKey] = useState<string | null>(null);
  const [exitingKey, setExitingKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const panelWidth = preferences.dailyPanelWidth;
  const setPanelWidth = onPanelWidthChange;
  const [panelMaxWidth, setPanelMaxWidth] = useState(() => maximumPanelWidth(FALLBACK_CONTAINER_WIDTH));
  const visiblePanelWidth = Math.min(panelWidth, panelMaxWidth);
  const homeBodyRef = useRef<HTMLDivElement>(null);
  const weekViewportRef = useRef<HTMLDivElement>(null);
  const hourScale = useRef<HTMLDivElement>(null);
  const [timelineHeight, setTimelineHeight] = useState(720);
  const [columnWidth, setColumnWidth] = useState(150);
  const [fontFamily, setFontFamily] = useState("sans-serif");
  useLayoutEffect(() => {
    const axis = hourScale.current;
    const viewport = weekViewportRef.current;
    if (!axis || !viewport) return;
    setFontFamily(getComputedStyle(axis).fontFamily);
    const measure = () => {
      setTimelineHeight(axis.getBoundingClientRect().height);
      setColumnWidth(dayWidth(viewport) - 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(axis);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  }, []);
  const statisticsOpenButtonRef = useRef<HTMLButtonElement>(null);
  const statisticsBackButtonRef = useRef<HTMLButtonElement>(null);
  const statisticsNavigatedRef = useRef(false);
  const dragRef = useRef<DragState | null>(null);
  const panelDragRef = useRef<PanelDragState | null>(null);
  const completingOverdueRef = useRef(false);
  const suppressClickRef = useRef(false);
  const audioContextRef = useRef<AudioContext | null>(null);

  // 页面跨过午夜时同步今天标记和过去日期的遮罩，并把视窗对齐到新的一周。
  useEffect(() => {
    const checkDate = () => {
      const current = new Date();
      setClock(current);
      if (localDateKey(current) === todayKey) return;
      miniDrag.current = null;
      setPreviewStart(null);
      setMonth(null);
      setTarget(null);
      windowOffsetRef.current = preferences.pastDays + initialStart(current);
      setVisibleOffset(windowOffsetRef.current);
      setToday(current);
    };
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = window.setTimeout(checkDate, midnight.getTime() - now.getTime());
    window.addEventListener("focus", checkDate);
    document.addEventListener("visibilitychange", checkDate);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", checkDate);
      document.removeEventListener("visibilitychange", checkDate);
    };
  }, [todayKey, preferences.pastDays, preferences.futureDays]);

  const requestId = useRef(0);
  const loadData = useCallback(async (nextPersonId?: string, force = false) => {
    if (completingOverdueRef.current && !force) return;
    const id = ++requestId.current;
    try {
      setLoadError(null);
      const next = await debugApi.schedule(nextPersonId || undefined, queryPast, queryFuture);
      if (id !== requestId.current) return;
      if (completingOverdueRef.current && !force) return;
      setClock(new Date());
      setSnapshot((current) => current && JSON.stringify(current) === JSON.stringify(next) ? current : next);
      setPersonId(next.personId ?? "");
    } catch (error) {
      if (id === requestId.current) setLoadError(`${CALENDAR_MESSAGES.loadFailed}: ${String(error)}`);
    }
  }, [queryPast, queryFuture]);

  useEffect(() => {
    if (active) void loadData();
  }, [active, loadData, todayKey]);

  useEffect(() => { setStatistics(null); }, [personId]);
  const [statsRevision, setStatsRevision] = useState(0);
  useEffect(() => {
    if (!active || !snapshot) return;
    const refresh = () => {
      if (document.hidden) return;
      void loadData(personId);
      setStatsRevision(value => value + 1);
    };
    const unsubscribe = debugApi.subscribeSchedule(personId, areas => {
      if (document.hidden) return;
      if (areas.some(area => area !== "accounting")) void loadData(personId);
      if (areas.includes("record") || areas.includes("accounting")) setStatsRevision(value => value + 1);
    });
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, loadData, personId, snapshot !== null]);

  useEffect(() => {
    if (!active || !personId) return;
    let cancelled = false;
    const refresh = async () => {
      setStatisticsLoading(true);
      try {
        const next = await debugApi.statistics(personId);
        if (!cancelled) { setStatistics(next); setStatisticsError(null); }
      } catch {
        if (!cancelled) {
          setStatistics(null);
          setStatisticsError(CALENDAR_MESSAGES.statisticsLoadFailed);
        }
      } finally {
        if (!cancelled) setStatisticsLoading(false);
      }
    };
    void refresh();
    return () => { cancelled = true; };
  }, [active, personId, todayKey, statsRevision]);

  useEffect(() => {
    if (!statisticsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      statisticsNavigatedRef.current = true;
      setStatisticsOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [statisticsOpen]);

  useEffect(() => {
    if (!active || !statisticsNavigatedRef.current) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 480;
    const timer = window.setTimeout(() => {
      (statisticsOpen ? statisticsBackButtonRef : statisticsOpenButtonRef).current?.focus();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active, statisticsOpen]);

  /** 完成写入后先让卡片退场，再刷新快照，避免列表重排截断动画。 */
  const completeOccurrence = useCallback(async (item: CalendarOccurrence) => {
    if (!item.deliveryId || !personId || completingKey || completingOverdueRef.current) return;
    completingOverdueRef.current = true;
    setCompletingKey(item.key);
    setActionError(null);
    try {
      await debugApi.completeDelivery(personId, item.deliveryId);
      setExitingKey(item.key);
      await new Promise<void>((resolve) => {
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.setTimeout(resolve, reducedMotion ? 0 : OVERDUE_EXIT_WAIT_MS);
      });
      await loadData(personId, true);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setActionError(CALENDAR_MESSAGES.completeFailed(reason));
    } finally {
      completingOverdueRef.current = false;
      setExitingKey(null);
      setCompletingKey(null);
    }
  }, [completingKey, loadData, personId]);

  const toggleOccurrenceCompletion = useCallback(async (item: CalendarOccurrence) => {
    if (!item.deliveryId || !personId || completingKey === item.key) return;
    setCompletingKey(item.key);
    setActionError(null);
    try {
      await debugApi.setDeliveryCompletion(personId, item.deliveryId, item.deliveryStatus !== "已完成");
      await loadData(personId);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setActionError(CALENDAR_MESSAGES.toggleCompletionFailed(reason));
    } finally {
      setCompletingKey(null);
    }
  }, [completingKey, loadData, personId]);


  useEffect(() => () => {
    const context = audioContextRef.current;
    if (context && context.state !== "closed") void context.close();
  }, []);

  const prepareGearAudio = useCallback(() => {
    if (!preferences.soundEnabled || preferences.soundVolume === 0) return;
    const context = audioContextRef.current ?? new AudioContext();
    audioContextRef.current = context;
    if (context.state === "suspended") void context.resume();
  }, [preferences.soundEnabled, preferences.soundVolume]);

  const playGearClick = useCallback(() => {
    if (!preferences.soundEnabled || preferences.soundVolume === 0) return;
    const context = audioContextRef.current ?? new AudioContext();
    audioContextRef.current = context;

    const emit = () => emitGearClick(context, preferences.soundVolume, preferences.soundTone);

    if (context.state === "suspended") void context.resume().then(emit);
    else emit();
  }, [preferences.soundEnabled, preferences.soundTone, preferences.soundVolume]);

  const alignToOffset = useCallback((offset: number, behavior: ScrollBehavior) => {
    const viewport = weekViewportRef.current;
    if (!viewport) return;
    viewport.scrollTo({ left: dayWidth(viewport) * offset, behavior });
    syncTodayWidth(viewport, past);
  }, [past]);

  useLayoutEffect(() => {
    if (!active) return;
    alignToOffset(windowOffsetRef.current, "instant");
    const observer = new ResizeObserver(() => alignToOffset(windowOffsetRef.current, "instant"));
    if (weekViewportRef.current) observer.observe(weekViewportRef.current);
    const handleResize = () => alignToOffset(windowOffsetRef.current, "auto");
    window.addEventListener("resize", handleResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", handleResize);
    };
  }, [active, alignToOffset, todayKey, past, future, previewStart]);

  const deliveriesByOccurrence = useMemo(() => indexDeliveries(snapshot?.deliveries ?? []), [snapshot]);
  const occurrences = useMemo(
    () => expandSnapshot(snapshot, days[0], days[days.length - 1], preferences.showCancelled, deliveriesByOccurrence),
    [days, deliveriesByOccurrence, preferences.showCancelled, snapshot, clock]
  );
  // 标记没有交付状态，仅在最近一条可见标记过期时重算灰显。
  useEffect(() => {
    if (!active) return;
    let next = Infinity;
    for (const item of occurrences) {
      if (item.type !== "marker" || !item.hasTime || item.isPast || item.dateKey !== todayKey) continue;
      const date = new Date(clock);
      date.setHours(0, item.startMinutes + 1, 0, 0);
      next = Math.min(next, date.getTime());
    }
    if (!Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setClock(new Date()), Math.max(0, next - Date.now()));
    return () => window.clearTimeout(timer);
  }, [active, clock, occurrences, todayKey]);

  const occurrencesByDate = useMemo(() => groupOccurrences(
    occurrences.filter(item => layers[item.type]), localDateKey(days[0]), localDateKey(days[days.length - 1])
  ), [occurrences, layers, days]);
  const markerRows = Math.max(0, ...Array.from(occurrencesByDate.values(), items =>
    items.filter(item => !item.hasTime).length));
  const dayLayouts = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d");
    const measure = (text: string, size: number, weight: number) => {
      if (!context) return text.length * size;
      context.font = `${weight} ${size}px ${fontFamily}`;
      return context.measureText(text).width;
    };
    const share = todayVisible ? (columnWidth + 1) * DAY_SHARE : 0;
    return new Map(Array.from(occurrencesByDate, ([date, items]) => [
      date, layoutDay(items.filter(item => item.hasTime), timelineHeight,
        preferences.occurrenceFontSize, columnWidth + share * (date === todayKey ? 6 : -1), preferences.occurrenceFontWeight, measure),
    ]));
  }, [occurrencesByDate, timelineHeight, columnWidth, preferences.occurrenceFontSize, preferences.occurrenceFontWeight, fontFamily, todayVisible, todayKey]);
  const overdueItems = useMemo(
    () => expandLatestOverdueItems(snapshot, clock, preferences.showCancelled, deliveriesByOccurrence),
    [deliveriesByOccurrence, preferences.showCancelled, snapshot, clock]
  );
  const [itemDetail, setItemDetail] = useState<{ item: CalendarOccurrence; anchor: HTMLElement; postpone?: boolean } | null>(null);
  const enterStatistics = () => {
    statisticsNavigatedRef.current = true;
    setItemDetail(null);
    setStatisticsOpen(true);
  };
  const leaveStatistics = () => {
    statisticsNavigatedRef.current = true;
    setStatisticsOpen(false);
  };
  const occurrenceByKey = useMemo(() => new Map(occurrences.map((item) => [item.key, item])), [occurrences]);
  /** 点击日历条目：在条目旁边弹出内容框，并阻止冒泡到日列（顺带切换选中日期）。 */
  const openItemDetail = (event: ReactMouseEvent<HTMLElement>, item: CalendarOccurrence) => {
    event.stopPropagation();
    setItemDetail({ item, anchor: event.currentTarget });
  };

  /**
   * 周视窗层面的兜底：指针捕获等因素可能把 click 重定向到视窗，此时用点击坐标反查条目。
   * 拖拽结束后的那次 click 不算点击（与日列选择的抑制逻辑一致）。
   */
  const handleWeekClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) return;
    const direct = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-occurrence-key]");
    const hit = direct
      ?? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-occurrence-key]")
      ?? null;
    const item = hit ? occurrenceByKey.get(hit.dataset.occurrenceKey ?? "") : undefined;
    if (hit && item) setItemDetail({ item, anchor: hit });
  };

  const setOffset = (nextOffset: number, behavior: ScrollBehavior = "smooth") => {
    const bounded = clampOffset(nextOffset, trackDayCount);
    windowOffsetRef.current = bounded;
    setVisibleOffset(bounded);
    alignToOffset(bounded, behavior);
  };

  const jump = (delta: number) => {
    const start = Math.max(-60, Math.min(54, delta));
    setMonth(null);
    setPreviewStart(null);
    setTarget(start);
    const index = Math.max(preferences.pastDays, -start) + start;
    windowOffsetRef.current = index;
    setVisibleOffset(index);
    if (past === Math.max(preferences.pastDays, -start) && future === Math.max(preferences.futureDays, start + 6)) {
      alignToOffset(index, "instant");
    }
  };

  const moveMiniRange = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = miniDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    const horizontal = event.clientX - drag.x;
    // 纵向手势既不启动拖动，也不能在松手时误触日期跳转。
    if (!drag.moved && Math.abs(horizontal) < 2) {
      if (Math.abs(event.clientY - drag.y) > 4) ignoreMiniClick.current = true;
      return;
    }
    const origin = dateDelta(monthDays[0]);
    if (!drag.moved) {
      drag.moved = true;
      setMonth(miniMonth);
      setPreviewStart(origin);
    }
    // 色带和周历共用吸附后的横向位移，鼠标高度不参与日期计算。
    const cell = event.currentTarget.getBoundingClientRect();
    const grid = event.currentTarget.parentElement!;
    const rowHeight = cell.height + parseFloat(getComputedStyle(grid).rowGap);
    const column = drag.grabbed % 7;
    const dx = Math.max(-column, Math.min(6 - column, snapCell(horizontal, cell.width)));
    const position = Math.max(-60, Math.min(54, drag.start + dx));
    drag.current = Math.round(position);

    // 跨周只在行尾折返，色带始终贴着日期行。
    const week = (position - origin) / 7;
    const line = Math.floor(week);
    const fraction = week - line;
    const overlay = grid.querySelector<HTMLElement>(".range-overlay")!;
    overlay.style.setProperty("--split", `${fraction * 100}%`);
    overlay.style.setProperty("--shift", `${line * rowHeight}px`);

    const trackPast = Math.max(queryPast, Math.min(60, 6 - origin));
    windowOffsetRef.current = trackPast + position;
    setVisibleOffset(trackPast + drag.current);
    if (previewStart !== null) alignToOffset(windowOffsetRef.current, "instant");
  };

  const finishMiniRange = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = miniDrag.current;
    if (!drag || drag.id !== event.pointerId) return;
    miniDrag.current = null;
    if (!drag.moved) return;
    ignoreMiniClick.current = true;
    const start = event.type === "pointerup" ? drag.current : drag.start;
    jump(start);
    if (start >= dateDelta(monthDays[0]) && start + 6 <= dateDelta(monthDays[41])) setMonth(miniMonth);
  };

  const handleScroll = () => {
    const viewport = weekViewportRef.current;
    if (!viewport) return;
    syncTodayWidth(viewport, past);
    if (dragRef.current || miniDrag.current) return;
    const nextOffset = clampOffset(Math.round(viewport.scrollLeft / dayWidth(viewport)), trackDayCount);
    if (nextOffset === windowOffsetRef.current) return;
    setMonth(null);
    windowOffsetRef.current = nextOffset;
    setVisibleOffset(nextOffset);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const width = dayWidth(event.currentTarget);
    prepareGearAudio();
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startScrollLeft: event.currentTarget.scrollLeft,
      lastNotchOffset: clampOffset(Math.round(event.currentTarget.scrollLeft / width), trackDayCount),
      moved: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientX - drag.startX;
    if (Math.abs(delta) > 4) drag.moved = true;
    if (!drag.moved) return;
    event.preventDefault();
    event.currentTarget.classList.add("dragging");
    const width = dayWidth(event.currentTarget);
    const nextScrollLeft = magneticScrollLeft(drag.startScrollLeft - delta, width, preferences.dampingStrength, trackDayCount);
    event.currentTarget.scrollLeft = nextScrollLeft;
    const previewOffset = clampOffset(Math.round(nextScrollLeft / width), trackDayCount);
    if (previewOffset !== drag.lastNotchOffset) {
      drag.lastNotchOffset = previewOffset;
      playGearClick();
    }
    if (previewOffset !== windowOffsetRef.current) {
      windowOffsetRef.current = previewOffset;
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.currentTarget.classList.remove("dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const nextOffset = clampOffset(Math.round(event.currentTarget.scrollLeft / dayWidth(event.currentTarget)), trackDayCount);
    dragRef.current = null;
    if (drag.moved) {
      setMonth(null);
      suppressClickRef.current = true;
      requestAnimationFrame(() => { suppressClickRef.current = false; });
    }
    setOffset(nextOffset);
  };

  const setBoundedPanelWidth = useCallback((width: number) => {
    setPanelWidth(Math.round(Math.min(panelMaxWidth, Math.max(MIN_PANEL_WIDTH, width))));
  }, [panelMaxWidth, setPanelWidth]);

  useLayoutEffect(() => {
    if (!active) return;
    const handleResize = () => {
      if (window.matchMedia("(max-width: 700px)").matches) return;
      const scene = homeBodyRef.current;
      if (!scene) return;
      const dock = scene.querySelector<HTMLElement>(".insights-dock");
      const style = getComputedStyle(scene);
      const maximum = maximumPanelWidth(scene.clientWidth - (dock?.offsetWidth ?? 0)
        - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
      setPanelMaxWidth(maximum);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, [active]);

  const handlePanelPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || window.matchMedia("(max-width: 700px)").matches) return;
    panelDragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: visiblePanelWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("dragging");
  };

  const handlePanelPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    setBoundedPanelWidth(drag.startWidth + event.clientX - drag.startX);
  };

  const handlePanelPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panelDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    panelDragRef.current = null;
    event.currentTarget.classList.remove("dragging");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handlePanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setBoundedPanelWidth(visiblePanelWidth - 16);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setBoundedPanelWidth(visiblePanelWidth + 16);
    } else if (event.key === "Home") {
      event.preventDefault();
      setBoundedPanelWidth(MIN_PANEL_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      setBoundedPanelWidth(panelMaxWidth);
    }
  };

  return (
    <div
      className="home-page"
      style={{
        "--occurrence-font-size": `${preferences.occurrenceFontSize}px`,
        "--occurrence-font-weight": String(preferences.occurrenceFontWeight),
        "--day-head-font-size": `${preferences.dayHeadFontSize}px`,
        "--day-head-font-weight": String(preferences.dayHeadFontWeight),
      } as CSSProperties}
    >
      {loadError && <div className="inline-error">{loadError}</div>}
      {actionError && <div className="inline-error">{actionError}</div>}
      {snapshot?.warnings.map((warning) => <div className="inline-error" key={warning}>{warning}</div>)}
      {itemDetail && (
        <CalendarItemDetail
          key={itemDetail.item.key}
          startPostponing={itemDetail.postpone}
          onChange={async (item, action, target) => {
            if (!personId || !item.deliveryId || completingKey) throw new Error(m.staleDelivery);
            setCompletingKey(item.key);
            setActionError(null);
            try {
              await debugApi.changeDelivery(personId, item.deliveryId, action, target);
              setItemDetail(current => current?.item.key === item.key ? null : current);
              await loadData(personId, true);
            } finally {
              setCompletingKey(null);
            }
          }}
          occurrence={occurrenceByKey.get(itemDetail.item.key) ?? itemDetail.item}
          anchor={itemDetail.anchor}
          onClose={() => setItemDetail(null)}
          onToggleCompletion={toggleOccurrenceCompletion}
          completionPending={!!completingKey}
        />
      )}

      <div className={`home-scene${statisticsOpen ? " statistics-open" : ""}`}>
        <div className="home-scene-track">
          <div className="home-calendar-scene" aria-hidden={statisticsOpen} inert={statisticsOpen}
            ref={homeBodyRef} style={{ "--side": `${visiblePanelWidth}px` } as CSSProperties}>
            <header className="cal-bar">
              <div className="cal-brand">
                <button aria-label={m.calendarMenu} aria-expanded={sidebar} onClick={() => setSidebar(!sidebar)}>
                  <svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18"/></svg>
                </button>
              </div>
              <button className="cal-today" onClick={() => jump(initialStart(today))}>{m.today}</button>
              <button className="prev" aria-label={m.calendarPrev} disabled={dateDelta(first) <= -60} onClick={() => jump(dateDelta(first) - 7)}><ChevronDown size={19}/></button>
              <button className="next" aria-label={m.calendarNext} disabled={dateDelta(last) >= 60} onClick={() => jump(dateDelta(first) + 7)}><ChevronDown size={19}/></button>
              <strong>{m.calendarWeek(visibleWeekNumber(first))}</strong>
            </header>
            {sidebar && <aside className="cal-side">
              <div className="mini-title">
                <strong>{m.calendarMonth(miniMonth)}</strong>
                {([-1, 1] as const).map(step => {
                  const next = new Date(monthStart.getFullYear(), monthStart.getMonth() + step, 1);
                  const edge = step < 0 ? new Date(monthStart.getFullYear(), monthStart.getMonth(), 0) : next;
                  return <button key={step} className={step < 0 ? "prev" : "next"} aria-label={step < 0 ? m.monthPrev : m.monthNext}
                    disabled={Math.abs(dateDelta(edge)) > 60} onClick={() => setMonth(next)}><ChevronDown size={17}/></button>;
                })}
              </div>
              <div className="mini-days" data-dragging={previewStart !== null}>
                {m.weekdays.map(day => <span key={day}>{day}</span>)}
                <div className="range-overlay" aria-hidden="true"><i/><i/></div>
                {monthDays.map((day, index) => {
                  const key = localDateKey(day);
                  const delta = dateDelta(day);
                  const selected = day >= first && day <= last;
                  return <button key={key} aria-label={longDateTitle(key)} aria-current={key === todayKey ? "date" : undefined}
                    className={day.getMonth() === miniMonth.getMonth() ? "" : "outside"}
                    aria-pressed={selected} disabled={Math.abs(delta) > 60}
                    data-start={selected && (day.getDay() === 0 || delta === dateDelta(first))}
                    data-end={selected && (day.getDay() === 6 || delta === dateDelta(last))}
                    onPointerDown={event => {
                      if (event.button !== 0 || !event.isPrimary) return;
                      ignoreMiniClick.current = false;
                      if (!selected) return;
                      event.currentTarget.setPointerCapture(event.pointerId);
                      miniDrag.current = {
                        id: event.pointerId, x: event.clientX, y: event.clientY, grabbed: index,
                        start: dateDelta(first), current: dateDelta(first), moved: false,
                      };
                    }}
                    onPointerMove={moveMiniRange}
                    onPointerUp={finishMiniRange}
                    onPointerCancel={finishMiniRange}
                    onLostPointerCapture={finishMiniRange}
                    onClick={event => {
                      if (event.detail && ignoreMiniClick.current) return;
                      jump(delta - day.getDay());
                      setMonth(day);
                    }}><span>{day.getDate()}</span></button>;
                })}
              </div>
              {overdueItems.length > 0 && (
                <section className="side-list pending-list" style={overdueStackVars(preferences.overduePalette)}>
                  <h3><CircleAlert size={16} aria-hidden="true"/>{m.needsConfirmation}<small>{overdueItems.length}</small></h3>
                  <div className="side-rows">
                    {overdueItems.map(item => (
                      <div className="pending-entry" key={item.key} data-exiting={exitingKey === item.key}>
                        <button className="pending-check" title={item.recurring ? m.completeOnce : m.markCompleted}
                          aria-label={`${item.recurring ? m.completeOnce : m.markCompleted} ${item.title}`}
                          disabled={!!completingKey || !isCompletableOccurrence(item)} onClick={() => void completeOccurrence(item)}>
                          <Circle size={17}/><Check size={13}/>
                        </button>
                        <button className="side-entry" title={item.title} onClick={event => openItemDetail(event, item)}>
                          <span>{item.title}</span>
                          <small>{overdueDateLabel(item.dateKey, clock)}　{item.timeLabel}　{occurrenceTypeLabel(item.type)}</small>
                        </button>
                        <button className="pending-postpone" title={m.postpone} aria-label={`${m.postpone} ${item.title}`}
                          disabled={!!completingKey} onClick={event => setItemDetail({ item, anchor: event.currentTarget, postpone: true })}>
                          <ClockArrowUp size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}
              <h3>{m.calendarLayers}</h3>
              {(["event", "task", "marker", "record"] as const).map(type =>
                <label key={type}><input type="checkbox" checked={layers[type]} onChange={() => setLayers(v => ({ ...v, [type]: !v[type] }))}/>
                  {m[type]}</label>)}
            </aside>}
            {sidebar && (
              <div
                className="home-divider"
                role="separator"
                aria-label={CALENDAR_MESSAGES.resizeDailyPanel}
                aria-orientation="vertical"
                aria-valuemin={MIN_PANEL_WIDTH}
                aria-valuemax={panelMaxWidth}
                aria-valuenow={visiblePanelWidth}
                tabIndex={0}
                title={CALENDAR_MESSAGES.resetDailyPanelWidth}
                onDoubleClick={() => setBoundedPanelWidth(DEFAULT_PANEL_WIDTH)}
                onKeyDown={handlePanelKeyDown}
                onPointerDown={handlePanelPointerDown}
                onPointerMove={handlePanelPointerMove}
                onPointerUp={handlePanelPointerEnd}
                onPointerCancel={handlePanelPointerEnd}
              />
            )}
            <div className="home-body">
        <div className="calendar-pane" style={{ "--marker-rows": markerRows } as CSSProperties}>
          <div className="cal-hours" aria-hidden="true">
            <span>{m.calendarTimeZone(first.getTimezoneOffset())}</span>
            <div ref={hourScale}>{Array.from({ length: 23 }, (_, index) =>
              <small key={index} style={{ top: occurrenceTop((index + 1) * 60) }}>{pad(index + 1)}:00</small>)}</div>
          </div>
          <div
            className={`week-viewport${previewStart !== null ? " range-dragging" : ""}`}
            ref={weekViewportRef}
            role="grid"
            onScroll={handleScroll}
            onClick={handleWeekClick}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
          >
            <div className="week-track" style={{ "--track-day-count": trackDayCount } as CSSProperties}>
              {days.map((day, index) => {
                const dateKey = localDateKey(day);
                const items = occurrencesByDate.get(dateKey) ?? [];
                const undated = items.filter(item => !item.hasTime);
                const timed = items.filter(item => item.hasTime);
                const itemStyle = (item: CalendarOccurrence): CSSProperties => {
                  const slot = dayLayouts.get(dateKey)!.get(item.key)!;
                  const bounds = {
                    left: `calc(${slot.left}% + 1px)`,
                    right: `calc(${100 - slot.left - slot.width}% + 2px)`,
                    top: slot.top,
                  };
                  if (slot.labelOffset === undefined) return { ...bounds, height: slot.height };
                  return {
                    ...bounds,
                    "--label-offset": `${slot.labelOffset}px`,
                    "--label-height": `${slot.height}px`,
                    "--time-display": slot.hideTime ? "none" : undefined,
                  } as CSSProperties;
                };
                const isToday = dateKey === todayKey;
                const isPastDay = dateKey < todayKey;
                return (
                  <div className="day-anchor" key={dateKey} role="presentation"
                    style={{ "--day-index": index, "--after-today": index > past ? 7 : 0 } as CSSProperties}>
                  <div
                    className={`calendar-day${isToday ? " today" : ""}${isPastDay ? " past" : ""}`}
                    role="gridcell"
                    aria-label={longDateTitle(dateKey)}
                  >
                    <span className="calendar-day-head">
                      <strong>{day.getDate()}</strong>
                      <em>{m.calendarWeekday(m.weekdays[day.getDay()])}</em>
                    </span>
                    {undated.length > 0 && (
                      <span className="day-marker-strip">
                        {undated.map(item => (
                          <span
                            className={item.type === "record"
                              ? `calendar-record-block record-${item.category} undated${item.verificationStatus === "unverified" ? " unverified" : ""}`
                              : `calendar-marker-item urgency-ball-${urgencyClass(item.urgency)}${occurrenceStateClass(item)}`}
                            key={item.key}
                            data-occurrence-key={item.key}
                            onClick={event => openItemDetail(event, item)}
                          >
                            {item.type === "record" && <b>{item.timeLabel}</b>}
                            <em>{item.title}</em>
                            {item.type !== "record" && <i className="marker-ball" aria-hidden="true" />}
                          </span>
                        ))}
                      </span>
                    )}
                    <span className="day-timeline">
                      {isToday && <i className="cal-now" aria-hidden="true" key={clock.getTime()} style={{ animationDelay: `-${(clock.getTime() - new Date(clock).setHours(0, 0, 0, 0)) / 1000}s` }}/>}
                      {timed.map((item) => item.type === "event" ? (
                        <span
                          className={`calendar-event-block urgency-bg-${urgencyClass(item.urgency)}${occurrenceStateClass(item)}`}
                          key={item.key}
                          data-occurrence-key={item.key}
                          style={itemStyle(item)}
                          title={item.title}
                          onClick={(event) => openItemDetail(event, item)}
                        >
                          <b>{item.timeLabel}</b>
                          <em>{item.title}</em>
                        </span>
                      ) : item.type === "record" ? (
                        <span
                          className={`calendar-record-block record-${item.category}${item.durationMinutes === 0 ? " partial" : ""}${item.verificationStatus === "unverified" ? " unverified" : ""}`}
                          key={item.key}
                          data-occurrence-key={item.key}
                          style={itemStyle(item)}
                          title={item.title}
                          onClick={(event) => openItemDetail(event, item)}
                        >
                          <b>{item.timeLabel}</b>
                          <em>{item.title}</em>
                        </span>
                      ) : item.type === "task" ? (
                        <span
                          className={`calendar-task-marker urgency-line-${urgencyClass(item.urgency)}${occurrenceStateClass(item)}`}
                          key={item.key}
                          data-occurrence-key={item.key}
                          style={itemStyle(item)}
                          title={item.title}
                          onClick={(event) => openItemDetail(event, item)}
                        >
                          <span className="task-marker-copy">
                            <b>{item.timeLabel}</b>
                            <em>{item.title}</em>
                          </span>
                        </span>
                      ) : (
                        <span
                          className={`calendar-marker-item timed urgency-ball-${urgencyClass(item.urgency)}${occurrenceStateClass(item)}`}
                          key={item.key}
                          data-occurrence-key={item.key}
                          style={itemStyle(item)}
                          title={item.title}
                          onClick={(event) => openItemDetail(event, item)}
                        >
                          <span className="marker-copy"><b>{item.timeLabel}</b><em>{item.title}</em></span>
                          <i className="marker-ball" aria-hidden="true" />
                        </span>
                      ))}
                    </span>
                  </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

            </div>
            <aside className="insights-dock" aria-label={m.statistics}>
              <header>
                <h2>{m.statistics}</h2>
                <button ref={statisticsOpenButtonRef} aria-label={m.openStatistics} title={m.openStatistics} onClick={enterStatistics}>
                  <ChartColumnIncreasing size={18} aria-hidden="true"/>
                </button>
              </header>
              <StatisticsSummary snapshot={statistics} loading={statisticsLoading} error={statisticsError}/>
            </aside>
          </div>
          <div aria-hidden={!statisticsOpen} inert={!statisticsOpen}>
            <StatisticsView
              snapshot={statistics}
              loading={statisticsLoading}
              error={statisticsError}
              onBack={leaveStatistics}
              backButtonRef={statisticsBackButtonRef}
            />
          </div>
        </div>
      </div>
    </div>
  );
}


const ITEM_DETAIL_FADE_MS = 300;

/**
 * 点击日历条目后弹出的内容框。
 * 压暗其余部分的遮罩与内容框一起淡入淡出（0.3s）；框用 portal + fixed 层贴近被点条目
 * 按实际展开高度上下平移，左右夹在内容区内，避免被日列与周视窗的 overflow 裁掉；
 * 锚点是条目元素本身，滚动/缩放只重新测量位置（不关闭），条目被移除时才自动关闭；
 * 点击遮罩或按 Esc 关闭（淡出结束后再卸载）。
 */
function CalendarItemDetail({ occurrence, anchor, onClose, onToggleCompletion, completionPending, startPostponing, onChange }: {
  startPostponing?: boolean;
  onChange: (item: CalendarOccurrence, action: "postpone" | "finishSeries" | "mark_incomplete", target?: string) => Promise<void>;
  occurrence: CalendarOccurrence;
  anchor: HTMLElement;
  onClose: () => void;
  onToggleCompletion: (item: CalendarOccurrence) => void;
  completionPending: boolean;
}) {
  const [rect, setRect] = useState(() => anchor.getBoundingClientRect());
  const m = CALENDAR_MESSAGES;
  const [action, setAction] = useState<"postpone" | "finishSeries" | null>(startPostponing ? "postpone" : null);
  const [error, setError] = useState("");
  const [target, setTarget] = useState(() => {
    const base = new Date([occurrence.dateKey, localDateKey(new Date())].sort()[1] + "T12:00");
    base.setDate(base.getDate() + 1);
    const minutes = occurrence.startMinutes;
    return localDateKey(base) + (occurrence.hasTime ? `T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}` : "");
  });
  const canAct = !!occurrence.deliveryId && occurrence.deliveryStatus !== "已取消" && occurrence.status !== "cancelled"
    && !(occurrence.recurring && occurrence.status === "completed");
  const canMove = canAct && occurrence.deliveryStatus !== "已完成" && occurrence.deliveryStatus !== "未完成";
  const completionLabel = occurrence.deliveryStatus === "已完成" ? m.markIncomplete : occurrence.recurring ? m.completeOnce : m.markCompleted;
  const [visible, setVisible] = useState(false);
  const [detailHeight, setDetailHeight] = useState(0);
  const detailRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const detail = detailRef.current;
    if (!detail) return;
    const measure = () => setDetailHeight(detail.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(detail);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setVisible(true));
    return () => {
      cancelAnimationFrame(frame);
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  /** 先播放淡出，再通知父级卸载。 */
  const requestClose = useCallback(() => {
    setVisible(false);
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(onClose, ITEM_DETAIL_FADE_MS);
  }, [onClose]);

  useEffect(() => {
    let frame = 0;
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!anchor.isConnected) {
          requestClose();
          return;
        }
        setRect(anchor.getBoundingClientRect());
      });
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(anchor);
    const shell = document.querySelector(".shell");
    if (shell) observer.observe(shell);
    window.addEventListener("scroll", sync, true);
    window.addEventListener("resize", sync);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", sync, true);
      window.removeEventListener("resize", sync);
    };
  }, [anchor, requestClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [requestClose]);

  const contentBounds = document.querySelector(".shell")?.getBoundingClientRect() ?? {
    left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight,
  };
  const style: CSSProperties = itemPopupPlacement(rect, contentBounds, detailHeight);
  // Marker 与 Record 没有日程业务状态；Record 单独显示事实确认状态。
  const statusLabel = occurrence.status
    ? CALENDAR_MESSAGES.statusLabels[occurrence.status] ?? occurrence.status
    : null;
  const detailStatusLabel = (occurrence.type === "event" || occurrence.type === "task") && occurrence.deliveryId
    ? occurrence.deliveryStatus === "已完成"
      ? CALENDAR_MESSAGES.overdueCompleted
      : occurrence.deliveryStatus === "未完成"
        ? CALENDAR_MESSAGES.confirmedIncomplete
      : occurrence.deliveryStatus === "已取消"
        ? CALENDAR_MESSAGES.statusLabels.cancelled
        : CALENDAR_MESSAGES.overdueIncomplete
    : statusLabel;

  return createPortal(
    <div
      className={`calendar-item-layer${visible ? " visible" : ""}`}
      style={{ bottom: Math.max(0, window.innerHeight - contentBounds.bottom) }}
      onClick={requestClose}
      role="dialog"
      aria-label={occurrence.title}
    >
      <div ref={detailRef} className="calendar-item-detail" style={style} onClick={(event) => event.stopPropagation()}>
        <div className="item-detail-head">
          <span className={occurrence.type === "record"
            ? `item-detail-dot record record-${occurrence.category}`
            : `item-detail-dot urgency-${urgencyClass(occurrence.urgency)}`} aria-hidden="true" />
          <strong>{occurrence.title}</strong>
          {canAct && (
            <button
              type="button"
              className={`item-detail-completion${occurrence.deliveryStatus === "已完成" ? " completed" : ""}`}
              aria-label={completionLabel}
              title={completionLabel}
              aria-pressed={occurrence.deliveryStatus === "已完成"}
              disabled={completionPending || !!action}
              onClick={() => onToggleCompletion(occurrence)}
            >
              {occurrence.deliveryStatus === "已完成" ? <CircleCheck size={18} aria-hidden="true" /> : <Circle size={18} aria-hidden="true" />}
            </button>
          )}
        </div>
        <div className="item-detail-meta">
          <span>{occurrenceTypeLabel(occurrence.type)}</span>
          {occurrence.type === "record" && occurrence.verificationStatus
            ? <span>{CALENDAR_MESSAGES.recordVerificationLabels[occurrence.verificationStatus]}</span>
            : detailStatusLabel && <span>{detailStatusLabel}</span>}
        </div>
        {/* 展开过程：先只露标题与类型行，随后向下抽拉显示下面的字段 */}
        <div className="item-detail-reveal">
          <div className="item-detail-reveal-inner">
            <dl className="item-detail-fields">
              <dt>{occurrence.timeAccuracyLabel ?? CALENDAR_MESSAGES.itemDetailTime}</dt>
              <dd>{occurrence.detailTimeLabel ?? `${occurrence.dateKey} ${occurrence.timeLabel}`}</dd>
              {(occurrence.plannedAt || occurrence.movedFrom) && <><dt>{m.originalSchedule}</dt><dd>{occurrence.plannedAt ?? occurrence.movedFrom}</dd></>}
              {occurrence.type === "record" && occurrence.origin && (
                <>
                  <dt>{CALENDAR_MESSAGES.recordOrigin}</dt>
                  <dd>{CALENDAR_MESSAGES.recordOriginLabels[occurrence.origin]}</dd>
                </>
              )}
              {occurrence.type === "record" && occurrence.timeAccuracy && (
                <>
                  <dt>{CALENDAR_MESSAGES.recordTimeAccuracy}</dt>
                  <dd>{CALENDAR_MESSAGES.recordAccuracyLabels[occurrence.timeAccuracy]}</dd>
                </>
              )}
              {occurrence.type === "record" && occurrence.evidence && (
                <>
                  <dt>{CALENDAR_MESSAGES.recordEvidence}</dt>
                  <dd>{occurrence.evidence}</dd>
                </>
              )}
              {occurrence.location && (
                <>
                  <dt>{CALENDAR_MESSAGES.itemDetailLocation}</dt>
                  <dd>{occurrence.location}</dd>
                </>
              )}
              {occurrence.description && (
                <>
                  <dt>{CALENDAR_MESSAGES.itemDetailDescription}</dt>
                  <dd>{occurrence.description}</dd>
                </>
              )}
            </dl>
            {canAct && (canMove || occurrence.recurring) && (
              <div className="delivery-actions">
                {!action ? <>
                  {canMove && <button disabled={completionPending} onClick={() => setAction("postpone")}>
                    <ClockArrowUp size={14}/>{occurrence.recurring ? m.postponeOnce : m.postpone}
                  </button>}
                  {occurrence.recurring && occurrence.deliveryStatus !== "未完成" && <button disabled={completionPending} onClick={() => setAction("finishSeries")}>
                    {occurrence.type === "task" ? m.finishTaskSeries : m.finishEventSeries}
                  </button>}
                  {occurrence.recurring && occurrence.deliveryStatus !== "未完成" && <button disabled={completionPending}
                    onClick={() => void onChange(occurrence, "mark_incomplete")}>{m.confirmIncompleteOnce}</button>}
                </> : <>
                  {action === "postpone"
                    ? <label>{m.postponeTo}<input type={occurrence.hasTime ? "datetime-local" : "date"} value={target}
                        disabled={completionPending} onChange={event => { setTarget(event.target.value); setError(""); }} /></label>
                    : <span>{m.finishSeriesHint}</span>}
                  {error && <span role="alert">{error}</span>}
                  <button disabled={completionPending} onClick={() => { setAction(null); setError(""); }}>{m.cancelDeliveryAction}</button>
                  <button className={action} disabled={completionPending || (action === "postpone" && (!canMove || !target))}
                    onClick={() => void onChange(occurrence, action, action === "postpone" ? target.replace("T", " ") : undefined)
                      .catch(reason => setError(reason instanceof Error ? reason.message : m.deliveryChangeFailed))}>
                    {action === "postpone" ? m.confirmPostpone : m.confirmFinishSeries}
                  </button>
                </>}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}



/**
 * 待确认逾期项：以「已提交」的终极提醒为准，每条只保留宿主最近一次。
 * 不能用实例反推"最近一次未完成"——周期任务的实例在生成窗口之外没有对应交付，
 * 反推会落到那些既无法完成、也不代表真实待办的旧日期上（例如窗口边界前一天的 9月8日）。
 */
function expandLatestOverdueItems(
  snapshot: ScheduleSnapshot | null,
  today: Date,
  showCancelled: boolean,
  deliveriesByOccurrence: Map<string, ScheduleDeliveryItem>
): CalendarOccurrence[] {
  if (!snapshot) return [];
  const outstanding = snapshot.deliveries.filter((delivery) => delivery.status === "已提交");
  if (outstanding.length === 0) return [];

  const sources: Array<{ type: ScheduleOccurrenceType; source: OccurrenceSource }> = [
    ...snapshot.events.map((source) => ({ type: "event" as const, source })),
    ...snapshot.tasks.map((source) => ({ type: "task" as const, source })),
  ];
  const rangeStart = earliestRuleStart(sources.map(({ source }) => source));
  if (!rangeStart) return [];

  const rangeEnd = `${localDateKey(today)} ${pad(today.getHours())}:${pad(today.getMinutes())}`;
  const expanded: CalendarOccurrence[] = [];
  for (const { type, source } of sources) {
    if (isTerminalStatus(source.status) && !(showCancelled && source.status === "cancelled")) continue;
    appendSourceOccurrences(expanded, type, source, rangeStart, rangeEnd, rangeEnd, deliveriesByOccurrence);
  }
  const byOccurrence = new Map(expanded.map((item) => [item.key, item]));

  const latestBySource = new Map<string, CalendarOccurrence>();
  for (const delivery of outstanding) {
    const item = byOccurrence.get(delivery.occurrenceId);
    if (!item || !item.isPast || isTerminalStatus(item.status)) continue;
    const sourceKey = `${item.type}:${item.sourceId}`;
    const current = latestBySource.get(sourceKey);
    if (!current || item.key > current.key) latestBySource.set(sourceKey, item);
  }
  return [...latestBySource.values()].sort((left, right) => right.dateKey.localeCompare(left.dateKey) || right.timeLabel.localeCompare(left.timeLabel));
}

function earliestRuleStart(sources: OccurrenceSource[]): string | null {
  const starts = sources.flatMap((source) => source.timeRules.map((rule) => rule.startAt));
  if (starts.length === 0) return null;
  const earliest = starts.sort((left, right) => left.localeCompare(right))[0];
  return earliest.length === 10 ? `${earliest} 00:00` : earliest;
}

function expandSnapshot(
  snapshot: ScheduleSnapshot | null,
  firstDay: Date,
  lastDay: Date,
  showCancelled: boolean,
  deliveriesByOccurrence: Map<string, ScheduleDeliveryItem>
): CalendarOccurrence[] {
  if (!snapshot) return [];
  const rangeStart = `${localDateKey(firstDay)} 00:00`;
  const rangeEnd = `${localDateKey(lastDay)} 23:59`;
  const now = new Date();
  const comparisonAt = `${localDateKey(now)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const occurrences: CalendarOccurrence[] = [];
  const correctedByOwner = new Map<string, ScheduleDeliveryItem[]>();
  for (const item of deliveriesByOccurrence.values()) {
    if (!item.actualAt || item.status !== "已完成") continue;
    const list = correctedByOwner.get(item.ownerId) ?? [];
    list.push(item);
    correctedByOwner.set(item.ownerId, list);
  }
  for (const event of snapshot.events) {
    if (event.status !== "cancelled" || showCancelled) {
      // 轨道首日也可能有前一天开始的长日程。
      const lookback = Math.ceil(Math.max(0, ...event.timeRules.map(rule => rule.durationMinutes ?? 0)) / 1440);
      const from = new Date(firstDay);
      from.setDate(from.getDate() - lookback);
      appendSourceOccurrences(occurrences, "event", event, `${localDateKey(from)} 00:00`, rangeEnd, comparisonAt, deliveriesByOccurrence, correctedByOwner.get(event.id));
    }
  }
  for (const task of snapshot.tasks) {
    if (task.status !== "cancelled" || showCancelled) {
      appendSourceOccurrences(occurrences, "task", task, rangeStart, rangeEnd, comparisonAt, deliveriesByOccurrence, correctedByOwner.get(task.id));
    }
  }
  for (const marker of snapshot.markers) {
    appendSourceOccurrences(occurrences, "marker", marker, rangeStart, rangeEnd, comparisonAt, deliveriesByOccurrence);
  }
  occurrences.push(...expandRecordOccurrences(snapshot.records ?? [], localDateKey(firstDay), localDateKey(lastDay)));
  return occurrences.sort((left, right) => left.dateKey.localeCompare(right.dateKey) || left.startMinutes - right.startMinutes);
}

function appendSourceOccurrences(
  target: CalendarOccurrence[],
  type: ScheduleOccurrenceType,
  source: OccurrenceSource,
  rangeStart: string,
  rangeEnd: string,
  comparisonAt: string,
  deliveriesByOccurrence: Map<string, ScheduleDeliveryItem>,
  corrected: ScheduleDeliveryItem[] = []
): void {
  const parsed = expandDisplayOccurrences({
    ownerType: type,
    ownerId: source.id,
    timeRules: source.timeRules,
    rangeStart,
    rangeEnd,
  }, corrected);
  for (const occurrence of parsed) {
    const delivery = deliveriesByOccurrence.get(occurrence.occurrenceId);
    const actualAt = delivery?.status === "已完成" ? delivery.actualAt : undefined;
    const displayAt = occurrence.displayAt;
    const occurrenceAt = parseProjectTime(displayAt);
    const rule = source.timeRules[occurrence.sourceRuleIndexes[0]];
    if (!occurrenceAt || !rule) continue;
    // Marker 没有交付与逾期语义，是否已过去只在渲染时按当前时间判断（见 markerOccurrenceIsPast）
    const isPast = type === "marker"
      ? markerOccurrenceIsPast(occurrence.scheduledAt, comparisonAt)
      : isOccurrenceOverdue(occurrence, comparisonAt);
    const recurring = source.timeRules.some(entry => !!entry.rrule);
    if (source.status === "completed" && recurring && occurrence.scheduledAt > (source.updatedAt ?? comparisonAt)) continue;
    if (source.status === "completed" && !isPast && delivery?.status !== "已完成") continue;
    target.push({
      recurring,
      movedFrom: rule.movedFrom,
      key: occurrence.occurrenceId,
      sourceId: source.id,
      type,
      dateKey: displayAt.slice(0, 10),
      ...(actualAt ? { plannedAt: occurrence.scheduledAt, timeAccuracyLabel: delivery?.timeAccuracy === "exact"
        ? CALENDAR_MESSAGES.actualTime : CALENDAR_MESSAGES.inferredTime } : {}),
      title: source.title,
      timeLabel: occurrenceTimeLabel(type, occurrenceAt.date, rule),
      hasTime: occurrenceAt.hasTime,
      startMinutes: occurrenceAt.date.getUTCHours() * 60 + occurrenceAt.date.getUTCMinutes(),
      durationMinutes: occurrence.durationMinutes,
      isPast,
      urgency: source.urgency || "正常",
      status: source.status,
      description: source.description,
      location: source.location,
      ...(delivery ? { deliveryId: delivery.id, deliveryStatus: delivery.status } : {}),
    });
  }
}

/** occurrenceId → 终极提醒 的索引；实例展开时按 occurrenceId 命中回填交付状态。 */
function indexDeliveries(deliveries: ScheduleDeliveryItem[]): Map<string, ScheduleDeliveryItem> {
  const index = new Map<string, ScheduleDeliveryItem>();
  for (const delivery of deliveries) index.set(delivery.occurrenceId, delivery);
  return index;
}

/** 只有存在「已提交」终极提醒的实例才可点「已完成」。 */
function isCompletableOccurrence(item: CalendarOccurrence): boolean {
  return Boolean(item.deliveryId && item.deliveryStatus === "已提交");
}

function occurrenceTimeLabel(type: ScheduleOccurrenceType, start: Date, rule: ScheduleTimeRule): string {
  const parsed = parseProjectTime(rule.startAt);
  if (!parsed?.hasTime) return CALENDAR_MESSAGES.allDay;
  const startLabel = fakeUtcTime(start);
  // 只有 Event 是时段；Task 与 Marker 都是时间点
  if (type !== "event") return startLabel;
  const end = new Date(start.getTime() + Math.max(0, rule.durationMinutes ?? 0) * 60_000);
  return `${startLabel}-${fakeUtcTime(end)}`;
}

function occurrenceTop(startMinutes: number): string {
  return `${Math.min(100, Math.max(0, startMinutes / (24 * 60) * 100))}%`;
}


function occurrenceStateClass(item: CalendarOccurrence): string {
  if (item.status === "cancelled") return " cancelled";
  if (item.deliveryStatus === "已完成") return " delivery-completed";
  if (item.status === "completed" && item.isPast) return " completed-past";
  if (item.type === "marker" && item.isPast) return " marker-past";
  return "";
}

/**
 * Marker 的“是否已过去”仅用于灰显，由前端按当前时间即时判断，不经过交付层：
 * 带时刻的按分钟比较；date-only 的当天仍算“今天”，只有更早的日期才算过去。
 */
function markerOccurrenceIsPast(scheduledAt: string, comparisonAt: string): boolean {
  if (scheduledAt.length === 10) return scheduledAt < comparisonAt.slice(0, 10);
  return scheduledAt < comparisonAt;
}

function groupOccurrences(items: CalendarOccurrence[], first: string, last: string): Map<string, CalendarOccurrence[]> {
  const grouped = new Map<string, CalendarOccurrence[]>();
  for (const item of items) {
    // 跨日只切分展示片段，详情、交付和完成操作仍以源实例的 key 定位。
    let date = item.dateKey;
    let start = item.startMinutes;
    let remaining = item.durationMinutes;
    while (date <= last) {
      if (date >= first) {
        const bucket = grouped.get(date) ?? [];
        bucket.push(date === item.dateKey ? item : { ...item, dateKey: date, startMinutes: start, durationMinutes: remaining });
        grouped.set(date, bucket);
      }
      if (item.type !== "event" || !(remaining > 1440 - start)) break;
      remaining -= 1440 - start;
      start = 0;
      const [year, month, day] = date.split("-").map(Number);
      date = localDateKey(new Date(year, month - 1, day + 1));
    }
  }
  return grouped;
}

function parseProjectTime(value: string): { date: Date; hasTime: boolean } | null {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?$/);
  if (!match) return null;
  return {
    date: new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] ?? 0), Number(match[5] ?? 0))),
    hasTime: match[4] !== undefined,
  };
}


/** 取七天窗口中间一天所属的 ISO 周，以该周周四确定跨年归属。 */
function visibleWeekNumber(first: Date): number {
  const middle = new Date(Date.UTC(first.getFullYear(), first.getMonth(), first.getDate() + 3));
  middle.setUTCDate(middle.getUTCDate() + 4 - (middle.getUTCDay() || 7));
  const yearStart = Date.UTC(middle.getUTCFullYear(), 0, 1);
  return 1 + Math.floor((middle.getTime() - yearStart) / (7 * 86_400_000));
}

function slidingDays(today: Date, pastDays: number, futureDays: number): Date[] {
  return Array.from({ length: pastDays + futureDays + 1 }, (_, index) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + index - pastDays)
  );
}

/** 吸附点保持等距。今天出入视窗时逐渐分配列宽，其他列按距视窗左边界的距离平移。 */
function syncTodayWidth(viewport: HTMLDivElement, todayIndex: number) {
  const width = dayWidth(viewport);
  if (!width) return;
  const offset = viewport.scrollLeft / width;
  const visible = Math.max(0, Math.min(1, todayIndex + 1 - offset, offset + VISIBLE_DAY_COUNT - todayIndex));
  const share = width * DAY_SHARE * visible;
  viewport.style.setProperty("--day-share", `${share}px`);
  viewport.style.setProperty("--day-shift", `${offset * share}px`);
}

function dayWidth(viewport: HTMLDivElement): number {
  return viewport.getBoundingClientRect().width / VISIBLE_DAY_COUNT;
}

function clampOffset(offset: number, trackDayCount: number): number {
  return Math.min(trackDayCount - VISIBLE_DAY_COUNT, Math.max(0, offset));
}

/** 距整天位置 40% 格宽内逐渐吸附，进入 12% 后贴住，格子中段原速跟手。 */
function snapCell(pixels: number, step: number): number {
  const raw = pixels / step;
  const nearest = Math.round(raw);
  const delta = raw - nearest;
  const t = Math.max(0, Math.min(1, (Math.abs(delta) - .12) / (.4 - .12)));
  return nearest + delta * t * t * (3 - 2 * t);
}

function magneticScrollLeft(rawScrollLeft: number, width: number, dampingStrength: number, trackDayCount: number): number {
  const maximum = (trackDayCount - VISIBLE_DAY_COUNT) * width;
  const bounded = Math.min(maximum, Math.max(0, rawScrollLeft));
  const snapPoint = Math.round(bounded / width) * width;
  const distance = bounded - snapPoint;
  const magneticRadius = width * 0.4;
  if (Math.abs(distance) >= magneticRadius) return bounded;
  const progress = Math.abs(distance) / magneticRadius;
  const exponent = 2 * Math.min(200, Math.max(50, dampingStrength)) / 100;
  return snapPoint + Math.sign(distance) * magneticRadius * progress ** exponent;
}

function fakeUtcTime(date: Date): string {
  return `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function longDateTitle(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric", weekday: "long" })
    .format(new Date(year, month - 1, day));
}

function shortDateTitle(dateKey: string): string {
  const [, month, day] = dateKey.split("-").map(Number);
  return `${month}月${day}日`;
}

function overdueDateLabel(dateKey: string, referenceDate: Date): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  const target = new Date(year, month - 1, day);
  const reference = new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate());
  const daysAgo = Math.round((reference.getTime() - target.getTime()) / 86_400_000);
  if (daysAgo === 0) return CALENDAR_MESSAGES.today;
  if (daysAgo === 1) return CALENDAR_MESSAGES.yesterday;
  if (daysAgo === 2) return CALENDAR_MESSAGES.beforeYesterday;
  if (daysAgo >= 3 && daysAgo <= 7) return CALENDAR_MESSAGES.daysAgo(daysAgo);
  return CALENDAR_MESSAGES.monthDay(month, day);
}

function isTerminalStatus(status?: string): boolean {
  return status === "completed" || status === "cancelled";
}

function maximumPanelWidth(containerWidth: number): number {
  const ratioMaximum = Math.floor((containerWidth - PANEL_DIVIDER_WIDTH) * MAX_PANEL_RATIO);
  const calendarMaximum = containerWidth - MIN_CALENDAR_WIDTH - PANEL_DIVIDER_WIDTH;
  return Math.max(MIN_PANEL_WIDTH, Math.min(ratioMaximum, calendarMaximum));
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function urgencyClass(urgency?: ScheduleUrgency): string {
  if (!urgency) return "normal";
  return { "宽松": "relaxed", "正常": "normal", "优先": "priority", "紧急": "urgent" }[urgency];
}

function occurrenceTypeLabel(type: OccurrenceType): string {
  if (type === "event") return CALENDAR_MESSAGES.event;
  if (type === "task") return CALENDAR_MESSAGES.task;
  if (type === "record") return CALENDAR_MESSAGES.record;
  return CALENDAR_MESSAGES.marker;
}
