import { currentLocale, t } from "../i18n";

/** Start of the local day of `at` (milliseconds) */
function startOfDay(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whole local days between the days of `at` and `now` (0: same day, 1: yesterday) */
function daysAgo(at: number, now: number): number {
  // Rounded: a day with a daylight-saving change is 23 or 25 hours long
  return Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000);
}

/** "Today", "Yesterday", or the date ("Mon, Nov 24"; with the year when it isn't this year's) */
export function dayLabel(at: number, now = Date.now()): string {
  const days = daysAgo(at, now);
  if (days === 0) return t("lib.today");
  if (days === 1) return t("lib.yesterday");
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(currentLocale(), {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Entries (newest first) grouped by local day, keeping their order */
export function groupByDay<T extends { executedAt: number }>(
  entries: T[],
  now = Date.now(),
): { label: string; entries: T[] }[] {
  const groups: { label: string; entries: T[] }[] = [];
  for (const entry of entries) {
    const label = dayLabel(entry.executedAt, now);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}

/** Short relative time: "just now", "5 min ago", "3 h ago", "2 d ago", then the date ("Nov 3") */
export function relativeTime(at: number, now = Date.now()): string {
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return t("lib.justNow");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t("lib.minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("lib.hoursAgo", { count: hours });
  const days = daysAgo(at, now);
  if (days < 7) return t("lib.daysAgo", { count: Math.max(days, 1) });
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString(currentLocale(), {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** Full local date and time, for tooltips */
export function fullTime(at: number): string {
  return new Date(at).toLocaleString(currentLocale(), { dateStyle: "medium", timeStyle: "short" });
}
