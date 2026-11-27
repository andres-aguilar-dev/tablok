import { CalendarDays, ChevronLeft, ChevronRight, Clock } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { currentLocale, useT } from "../../i18n";
import type { TemporalKind } from "../../lib/filters";
import { IconButton } from "./iconButton";

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const pad = (value: number) => String(value).padStart(2, "0");

/** The date and time in `value` (what's missing comes from now) */
export function parseTemporal(value: string, now = new Date()): Parts {
  const date = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  const time = value.match(/(?:^|[ T])(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  return {
    year: date ? Number(date[1]) : now.getFullYear(),
    month: date ? Number(date[2]) - 1 : now.getMonth(),
    day: date ? Number(date[3]) : now.getDate(),
    hour: time ? Number(time[1]) : 0,
    minute: time ? Number(time[2]) : 0,
    second: time?.[3] ? Number(time[3]) : 0,
  };
}

/** `2026-11-27`, `2026-11-27 14:30:00` or `14:30:00`, as databases read them */
export function formatTemporal(parts: Parts, kind: TemporalKind): string {
  const date = `${parts.year}-${pad(parts.month + 1)}-${pad(parts.day)}`;
  const time = `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
  return kind === "date" ? date : kind === "time" ? time : `${date} ${time}`;
}

/** Days of the month view: leading days of the previous month are null */
function monthGrid(year: number, month: number, weekStartsOn: number): (number | null)[] {
  const first = (new Date(year, month, 1).getDay() - weekStartsOn + 7) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  return [...Array.from({ length: first }, () => null), ...Array.from({ length: days }, (_, i) => i + 1)];
}

/**
 * Calendar button for a text field holding a date, a timestamp or a time: picks with a calendar
 * (and hour / minute / second fields for timestamps; only those for times) and writes the value in
 * the field, which can still be typed in.
 */
export function TemporalPicker({
  kind,
  value,
  onChange,
}: {
  kind: TemporalKind;
  value: string;
  onChange: (value: string) => void;
}) {
  const t = useT();
  const button = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState({ year: 0, month: 0 });
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const parts = parseTemporal(value);
  const locale = currentLocale();
  // Weeks start on Sunday in English (US), on Monday in Spanish
  const weekStartsOn = locale === "en-US" ? 0 : 1;

  // Escape closes it (and doesn't reach the dialogs underneath)
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  const toggle = () => {
    if (!open) setView({ year: parts.year, month: parts.month });
    setPosition(null);
    setOpen(!open);
  };

  // Below the button, kept inside the window (measured hidden first)
  useLayoutEffect(() => {
    if (!open || !button.current || !panel.current) return;
    const anchor = button.current.getBoundingClientRect();
    const { width, height } = panel.current.getBoundingClientRect();
    const below = anchor.bottom + 4 + height <= window.innerHeight - 8;
    setPosition({
      left: Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)),
      top: below ? anchor.bottom + 4 : Math.max(8, anchor.top - height - 4),
    });
  }, [open]);

  const set = (patch: Partial<Parts>) => onChange(formatTemporal({ ...parts, ...patch }, kind));
  const shiftMonth = (delta: number) =>
    setView(({ year, month }) => {
      const date = new Date(year, month + delta, 1);
      return { year: date.getFullYear(), month: date.getMonth() };
    });
  const now = new Date();
  const setNow = () =>
    set({
      year: now.getFullYear(),
      month: now.getMonth(),
      day: now.getDate(),
      ...(kind === "date" ? {} : { hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds() }),
    });

  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 7 + weekStartsOn + i).toLocaleDateString(locale, { weekday: "narrow" }),
  );
  // (setFullYear: `new Date(y, …)` reads years below 100 as 19xx)
  const first = new Date(2000, view.month, 1);
  first.setFullYear(view.year);
  const title = first.toLocaleDateString(locale, { month: "long", year: "numeric" });
  const selectedHere = parts.year === view.year && parts.month === view.month;
  const isToday = (day: number) =>
    now.getFullYear() === view.year && now.getMonth() === view.month && now.getDate() === day;

  const timeField = (field: "hour" | "minute" | "second", max: number) => (
    <input
      type="number"
      min={0}
      max={max}
      value={pad(parts[field])}
      aria-label={t(
        field === "hour" ? "query.pickerHour" : field === "minute" ? "query.pickerMinute" : "query.pickerSecond",
      )}
      onChange={(event) => {
        const number = Number(event.target.value);
        if (Number.isFinite(number)) set({ [field]: Math.min(max, Math.max(0, Math.trunc(number))) });
      }}
      className="h-7 w-11 rounded-md border border-line-strong bg-surface text-center text-[13px] tabular-nums outline-none focus:border-accent [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
    />
  );

  return (
    <>
      <span ref={button} className="inline-flex">
        <IconButton
          label={t(kind === "time" ? "query.pickTime" : "query.pickDate")}
          active={open}
          onClick={toggle}
          className="size-8"
        >
          {kind === "time" ? <Clock size={14} /> : <CalendarDays size={14} />}
        </IconButton>
      </span>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[80]" onMouseDown={() => setOpen(false)}>
            <div
              ref={panel}
              style={{
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                visibility: position ? "visible" : "hidden",
              }}
              className="absolute flex w-64 flex-col gap-2 rounded-lg border border-line-strong bg-raised p-2 shadow-xl shadow-shade/50"
              onMouseDown={(event) => event.stopPropagation()}
            >
              {kind !== "time" && (
                <>
                  <div className="flex items-center justify-between">
                    <IconButton label={t("query.pickerPrevMonth")} className="size-7" onClick={() => shiftMonth(-1)}>
                      <ChevronLeft size={14} />
                    </IconButton>
                    <span className="text-[13px] font-medium first-letter:uppercase">{title}</span>
                    <IconButton label={t("query.pickerNextMonth")} className="size-7" onClick={() => shiftMonth(1)}>
                      <ChevronRight size={14} />
                    </IconButton>
                  </div>
                  <div className="grid grid-cols-7 gap-0.5 text-center">
                    {weekdays.map((weekday, index) => (
                      <span key={index} className="py-1 text-[10.5px] font-medium text-faint uppercase">
                        {weekday}
                      </span>
                    ))}
                    {monthGrid(view.year, view.month, weekStartsOn).map((day, index) =>
                      day === null ? (
                        <span key={`empty-${index}`} />
                      ) : (
                        <button
                          key={day}
                          type="button"
                          onClick={() => {
                            set({ year: view.year, month: view.month, day });
                            if (kind === "date") setOpen(false);
                          }}
                          className={`h-7 rounded-md text-[12.5px] tabular-nums transition-colors ${
                            selectedHere && parts.day === day
                              ? "bg-accent font-semibold text-accent-fg"
                              : isToday(day)
                                ? "text-fg ring-1 ring-accent/60 ring-inset hover:bg-hover"
                                : "text-fg hover:bg-hover"
                          }`}
                        >
                          {day}
                        </button>
                      ),
                    )}
                  </div>
                </>
              )}
              {kind !== "date" && (
                <div className={`flex items-center gap-1 ${kind === "datetime" ? "border-t border-line pt-2" : ""}`}>
                  <Clock size={13} className="mr-1 text-faint" />
                  {timeField("hour", 23)}
                  <span className="text-faint">:</span>
                  {timeField("minute", 59)}
                  <span className="text-faint">:</span>
                  {timeField("second", 59)}
                </div>
              )}
              <div className="flex items-center justify-between border-t border-line pt-2">
                <button
                  type="button"
                  onClick={setNow}
                  className="rounded px-1.5 py-0.5 text-xs text-accent-text hover:bg-hover"
                >
                  {t(kind === "date" ? "query.pickerToday" : "query.pickerNow")}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded bg-accent px-2.5 py-0.5 text-xs font-medium text-accent-fg hover:bg-accent-hover"
                >
                  {t("query.pickerDone")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
