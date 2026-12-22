/**
 * 日历右侧常驻统计与详细统计页共用指标和逐日图表。
 */

import { useState, type RefObject } from "react";
import { Activity, ArrowLeft, Moon, Wallet } from "lucide-react";
import { CALENDAR_MESSAGES } from "../../../../messages";
import type { StatisticsSnapshot } from "../../types";

interface StatisticsViewProps {
  snapshot: StatisticsSnapshot | null;
  loading: boolean;
  error: string | null;
  onBack: () => void;
  backButtonRef: RefObject<HTMLButtonElement | null>;
}

const moneyFormatter = new Intl.NumberFormat("zh-CN", {
  style: "currency", currency: "CNY", maximumFractionDigits: 2,
});
const durationFormatter = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
type StatisticsPanelKind = "exercise" | "finance" | "sleep";

function DailyBars({ days, kind }: { days: StatisticsSnapshot["daily"]; kind: StatisticsPanelKind }) {
  const values = days.map((day) => kind === "exercise" ? day.exerciseMinutes : kind === "sleep" ? day.sleepMinutes : day.expense);
  const max = Math.max(0, ...values.map((value) => value ?? 0));
  return <div className={`statistics-daily-bars statistics-daily-bars-${kind}`} aria-label={CALENDAR_MESSAGES.statisticsDailyChart}>
    {days.map((day, index) => {
      const value = values[index];
      const label = value === null ? CALENDAR_MESSAGES.statisticsDailyMissing
        : kind === "finance" ? moneyFormatter.format(value)
          : `${durationFormatter.format(value)} ${CALENDAR_MESSAGES.statisticsMinutes}`;
      return <span className="statistics-daily-slot" key={day.date} title={CALENDAR_MESSAGES.statisticsDailyValue(day.date, label)} aria-label={CALENDAR_MESSAGES.statisticsDailyValue(day.date, label)}>
        <span className={`statistics-daily-bar${value === null ? " missing" : ""}`} style={{ height: value === null ? "0" : `${Math.max(value > 0 ? 4 : 2, max > 0 ? value / max * 30 : 0)}px` }} />
        <span className="statistics-daily-date">{Number(day.date.slice(-2))}</span>
      </span>;
    })}
  </div>;
}

type SummaryProps = Pick<StatisticsViewProps, "snapshot" | "loading" | "error">;

export function StatisticsSummary({ snapshot, loading, error }: SummaryProps) {
  const m = CALENDAR_MESSAGES;
  const { exercise, sleep, sleepDaysLabel, weekFinanceReady, weekFinance, weekDays, financeStatus } =
    statisticsMetrics(snapshot, loading);
  const expense = weekFinanceReady ? moneyFormatter.format((weekFinance?.expense ?? 0) / Math.max(1, weekDays)) : "—";
  const entries = [
    { kind: "exercise", label: m.statisticsExercise, ...exercise },
    { kind: "sleep", label: m.statisticsSleep, ...sleep },
    { kind: "finance", label: m.statisticsExpense, value: expense, unit: "", status: financeStatus },
  ] as const;
  return <>
    <p role={error ? "alert" : undefined}>{error || m.statisticsWeekDailyAverage}</p>
    {entries.map(entry => (
      <section key={entry.kind} className={`insight insight-${entry.kind}`}>
        <h3>{entry.label}</h3>
        <strong title={entry.kind === "sleep" ? sleepDaysLabel : undefined}>{entry.value}{entry.unit && <small>{entry.unit}</small>}</strong>
        <DailyBars days={snapshot?.daily ?? []} kind={entry.kind}/>
        {entry.value === "—" && <p>{entry.status}</p>}
      </section>
    ))}
  </>;
}

function statisticsMetrics(snapshot: StatisticsSnapshot | null, loading: boolean) {
  const weekDays = snapshot?.week?.elapsedDays ?? 0;
  const weekDaysLabel = snapshot?.week ? CALENDAR_MESSAGES.statisticsWeekElapsedDays(weekDays) : "—";
  const sleepRecordedDays = snapshot?.week?.sleepRecordedDays ?? 0;
  const sleepDaysLabel = snapshot?.week ? CALENDAR_MESSAGES.statisticsRecordedDays(sleepRecordedDays) : "—";
  const activityMetric = (kind: "sleep" | "exercise", weekly: boolean) => {
    if (!snapshot) return { value: "—", unit: "", status: loading ? CALENDAR_MESSAGES.statisticsLoading : CALENDAR_MESSAGES.statisticsUnavailable };
    if (!snapshot.activitiesAvailable) return { value: "—", unit: "", status: CALENDAR_MESSAGES.statisticsUnavailable };
    const summary = weekly ? snapshot.week?.[kind] : snapshot[kind];
    if (!summary) return { value: "—", unit: "", status: CALENDAR_MESSAGES.statisticsUnavailable };
    if (summary.recordCount === 0) return { value: "—", unit: "", status: CALENDAR_MESSAGES.statisticsNoRecords };
    const divisor = weekly ? (kind === "sleep" ? sleepRecordedDays : weekDays) : 1;
    if (divisor <= 0) return { value: "—", unit: "", status: CALENDAR_MESSAGES.statisticsUnavailable };
    const minutes = summary.durationMinutes / divisor;
    const status = weekly ? CALENDAR_MESSAGES.statisticsConfirmedRecords : CALENDAR_MESSAGES.statisticsDuration;
    return minutes >= 60
      ? { value: durationFormatter.format(minutes / 60), unit: CALENDAR_MESSAGES.statisticsHours, status }
      : { value: durationFormatter.format(minutes), unit: CALENDAR_MESSAGES.statisticsMinutes, status };
  };
  const exercise = activityMetric("exercise", true);
  const sleep = activityMetric("sleep", true);
  const exerciseDetail = activityMetric("exercise", false);
  const sleepDetail = activityMetric("sleep", false);
  const weekFinance = snapshot?.week?.finance;
  const monthFinance = snapshot?.finance;
  const weekFinanceReady = weekFinance?.status === "ready";
  const monthFinanceReady = monthFinance?.status === "ready";
  const financeStatus = weekFinanceReady ? CALENDAR_MESSAGES.statisticsExpense
    : weekFinance?.status === "unavailable" ? CALENDAR_MESSAGES.statisticsUnavailable
      : loading ? CALENDAR_MESSAGES.statisticsLoading : CALENDAR_MESSAGES.statisticsNoBills;
  return { exercise, sleep, exerciseDetail, sleepDetail, weekDays, weekDaysLabel, sleepDaysLabel,
    weekFinance, monthFinance, weekFinanceReady, monthFinanceReady, financeStatus };
}

/** 同一天的三项指标共享一列，悬停预览，点击或键盘选择可固定高亮。 */
export function StatisticsView({ snapshot, loading, error, onBack, backButtonRef }: StatisticsViewProps) {
  const m = CALENDAR_MESSAGES;
  const [selected, select] = useState("");
  const [hover, preview] = useState("");
  const days = snapshot?.daily ?? [];
  const last = days[days.length - 1]?.date;
  const range = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
  const { exercise, sleep, exerciseDetail, sleepDetail, sleepDaysLabel, weekFinance, monthFinance,
    weekFinanceReady, monthFinanceReady, weekDays, financeStatus } = statisticsMetrics(snapshot, loading);
  const currency = (amount?: number | null) => amount == null ? "—" : moneyFormatter.format(amount);
  const rows = [
    { kind: "exercise", Icon: Activity, label: m.statisticsExercise, ...exercise,
      total: exerciseDetail.value + exerciseDetail.unit, note: snapshot?.activitiesAvailable ? m.statisticsRecordCount(snapshot.exercise.recordCount) : exercise.status,
      values: days.map(day => day.exerciseMinutes) },
    { kind: "sleep", Icon: Moon, label: m.statisticsSleep, ...sleep,
      total: sleepDetail.value + sleepDetail.unit, note: snapshot?.activitiesAvailable ? m.statisticsRecordCount(snapshot.sleep.recordCount) : sleep.status,
      values: days.map(day => day.sleepMinutes) },
    { kind: "finance", Icon: Wallet, label: m.statisticsExpense, status: financeStatus,
      value: weekFinanceReady ? currency((weekFinance?.expense ?? 0) / Math.max(1, weekDays)) : "—", unit: "",
      total: monthFinanceReady ? currency(monthFinance?.expense) : "—",
      note: monthFinanceReady ? m.statisticsBillCount(monthFinance?.billCount ?? 0)
        : monthFinance?.status === "unavailable" ? m.statisticsUnavailable : loading ? m.statisticsLoading : m.statisticsNoBills,
      values: days.map(day => day.expense) },
  ];
  return (
    <section className="statistics-scene" aria-label={m.statistics}>
      <header className="report-bar">
        <button ref={backButtonRef} className="statistics-back" type="button" aria-label={m.backToCalendar} title={m.backToCalendar} onClick={onBack}>
          <ArrowLeft size={22}/>
        </button>
        <h1>{m.statistics}</h1>
        {last && <span>{range.formatRange(new Date(days[0].date + "T12:00"), new Date(last + "T12:00"))}</span>}
      </header>
      {error && <p role="alert">{error}</p>}
      <div className="report-scroll">
        <div className="report-grid">
          <div className="report-column report-averages">
            <h2>{m.statisticsOverview}</h2>
            {rows.map(({ Icon, ...row }) => <section key={row.kind} className={row.kind}>
              <h3><Icon size={18}/>{row.label}</h3>
              <strong>{row.value}<small>{row.unit}</small></strong>
              <span>{row.value === "—" ? row.status : m.statisticsWeekDailyAverage}</span>
              {row.kind === "sleep" && row.value !== "—" && <span>{sleepDaysLabel}</span>}
            </section>)}
          </div>
          <div className="report-days" onPointerLeave={() => preview("")}>
            {days.map(({ date }, i) => {
              const weekday = m.statisticsWeekday(m.weekdays[new Date(date + "T12:00").getDay()]);
              return <button key={date} className="report-column report-day" aria-pressed={selected === date}
                data-highlight={(hover || selected) === date} data-today={date === last}
                onPointerEnter={event => { if (event.pointerType === "mouse") preview(date); }}
                onClick={() => select(selected === date ? "" : date)}>
                <span className="report-date">{weekday}<b>{Number(date.slice(-2))}</b></span>
                {rows.map(row => {
                  const value = row.values[i];
                  const max = Math.max(1, ...row.values.map(v => v ?? 0));
                  const label = value == null ? m.statisticsDailyMissing : row.kind === "finance" ? currency(value)
                    : value >= 60 ? m.statisticsTimeValue(Math.floor(value / 60), Math.floor(value % 60))
                      : durationFormatter.format(value) + m.statisticsMinutes;
                  const title = row.label + " " + m.statisticsDailyValue(date, label);
                  return <span className={`report-cell ${row.kind}`} key={row.kind} title={title} aria-label={title}>
                    <span>{label}</span>
                    <i style={{ height: `${(value ?? 0) / max * 72}%` }}/>
                  </span>;
                })}
              </button>;
            })}
            {!days.length && <p>{loading ? m.statisticsLoading : m.statisticsUnavailable}</p>}
          </div>
          <div className="report-column report-totals">
            <h2>{m.statisticsTotals}</h2>
            {rows.map(row => <section key={row.kind}>
              <h3>{row.kind === "finance" ? m.statisticsMonthly : row.label + " · " + m.statisticsDuration}</h3>
              {row.kind === "finance" && <span>{m.statisticsExpense}</span>}
              <strong>{row.total}</strong>
              {row.kind === "finance" && monthFinanceReady && <span>{m.statisticsIncome}　{currency(monthFinance?.income)}</span>}
              <span>{row.note}</span>
            </section>)}
          </div>
        </div>
      </div>
    </section>
  );
}
