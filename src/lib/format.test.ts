import { describe, expect, it } from "vitest";

import { formatBytes } from "./format";

describe("formatBytes", () => {
  it("picks the unit and keeps one decimal below 10", () => {
    expect(formatBytes(0, "en-US")).toBe("0 B");
    expect(formatBytes(512, "en-US")).toBe("512 B");
    expect(formatBytes(15 * 1024 * 1024, "en-US")).toBe("15 MB");
    expect(formatBytes(1.24 * 1024 ** 3, "en-US")).toBe("1.2 GB");
    expect(formatBytes(1.24 * 1024 ** 3, "es")).toBe("1,2 GB");
    expect(formatBytes(8192, "en-US")).toBe("8.0 KB");
  });
});
