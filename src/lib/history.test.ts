import { describe, expect, it } from "vitest";

import { dayLabel, groupByDay, relativeTime } from "./history";

// Local times, so the tests don't depend on the machine's time zone
const at = (month: number, day: number, hour = 12, minute = 0, year = 2026) =>
  new Date(year, month - 1, day, hour, minute).getTime();
const now = at(11, 27, 10, 30);

describe("dayLabel", () => {
  it("names today and yesterday by local day, not by 24-hour windows", () => {
    expect(dayLabel(at(11, 27, 0, 5), now)).toBe("Today");
    expect(dayLabel(at(11, 26, 23, 59), now)).toBe("Yesterday");
    expect(dayLabel(at(11, 26, 0, 1), now)).toBe("Yesterday");
  });

  it("uses the date for older days, with the year only when it differs", () => {
    expect(dayLabel(at(11, 24), now)).toBe("Tue, Nov 24");
    expect(dayLabel(at(12, 31, 12, 0, 2025), now)).toBe("Wed, Dec 31, 2025");
  });
});

describe("groupByDay", () => {
  it("groups consecutive entries of the same day and keeps their order", () => {
    const entries = [at(11, 27, 10), at(11, 27, 9), at(11, 26, 18), at(11, 20), at(11, 20, 8)].map(
      (executedAt, id) => ({ id, executedAt }),
    );
    const groups = groupByDay(entries, now);
    expect(groups.map((g) => g.label)).toEqual(["Today", "Yesterday", "Fri, Nov 20"]);
    expect(groups.map((g) => g.entries.map((e) => e.id))).toEqual([[0, 1], [2], [3, 4]]);
  });

  it("returns no groups without entries", () => {
    expect(groupByDay([], now)).toEqual([]);
  });
});

describe("relativeTime", () => {
  it("counts minutes and hours", () => {
    expect(relativeTime(now - 20_000, now)).toBe("just now");
    expect(relativeTime(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(relativeTime(now - 59 * 60_000, now)).toBe("59 min ago");
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe("3 h ago");
  });

  it("counts days, then shows the date", () => {
    expect(relativeTime(at(11, 25, 12), now)).toBe("2 d ago");
    expect(relativeTime(at(11, 26, 9), now)).toBe("1 d ago");
    expect(relativeTime(at(11, 3), now)).toBe("Nov 3");
    expect(relativeTime(at(3, 3, 12, 0, 2025), now)).toBe("Mar 3, 2025");
  });

  it("treats times in the future (clock changes) as just now", () => {
    expect(relativeTime(now + 60_000, now)).toBe("just now");
  });
});
