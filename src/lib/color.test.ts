import { describe, expect, it } from "vitest";
import { contrastRatio, normalizeHex, parseHex, readableTextOn, withAlpha } from "./color";
import { ACCENT_PRESETS, DEFAULT_ACCENT, sanitizeAppearance } from "./theme";

describe("parseHex / normalizeHex", () => {
  it("accepts short and long hex, with or without #", () => {
    expect(parseHex("#2f7cf6")).toEqual({ r: 47, g: 124, b: 246 });
    expect(parseHex("fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex(" #2F7CF6 ")).toBe("#2f7cf6");
  });

  it("rejects anything else", () => {
    expect(parseHex("blue")).toBeNull();
    expect(parseHex("#12345")).toBeNull();
    expect(normalizeHex(42)).toBeNull();
    expect(normalizeHex(undefined)).toBeNull();
  });
});

describe("contrastRatio", () => {
  it("is 21 for black on white and 1 for the same color", () => {
    expect(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 })).toBeCloseTo(21, 5);
    expect(contrastRatio({ r: 47, g: 124, b: 246 }, { r: 47, g: 124, b: 246 })).toBe(1);
  });
});

describe("readableTextOn", () => {
  it("keeps white text on typical accents", () => {
    expect(readableTextOn(DEFAULT_ACCENT)).toBe("#ffffff");
    expect(readableTextOn("#000000")).toBe("#ffffff");
  });

  it("uses black text on light colors", () => {
    expect(readableTextOn("#facc15")).toBe("#000000");
    expect(readableTextOn("#ffffff")).toBe("#000000");
    expect(readableTextOn("#7dd3fc")).toBe("#000000");
  });

  it("gives white text on every preset accent", () => {
    for (const preset of ACCENT_PRESETS) expect(readableTextOn(preset.color), preset.name).toBe("#ffffff");
  });

  it("falls back to white for invalid colors", () => {
    expect(readableTextOn("nope")).toBe("#ffffff");
  });
});

describe("withAlpha", () => {
  it("returns an rgba() string", () => {
    expect(withAlpha("#2f7cf6", 0.16)).toBe("rgba(47, 124, 246, 0.16)");
  });
});

describe("sanitizeAppearance", () => {
  it("defaults to dark with the default blue when missing", () => {
    expect(sanitizeAppearance(undefined)).toEqual({ theme: "dark", accent: DEFAULT_ACCENT });
    expect(sanitizeAppearance({ zoom: 1.2 })).toEqual({ theme: "dark", accent: DEFAULT_ACCENT });
  });

  it("drops invalid values and normalizes the accent", () => {
    expect(sanitizeAppearance({ theme: "sepia", accent: "red" })).toEqual({ theme: "dark", accent: DEFAULT_ACCENT });
    expect(sanitizeAppearance({ theme: "light", accent: "#E5484D" })).toEqual({ theme: "light", accent: "#e5484d" });
  });

  it("has unique presets with the default first", () => {
    expect(ACCENT_PRESETS[0].color).toBe(DEFAULT_ACCENT);
    expect(new Set(ACCENT_PRESETS.map((p) => p.color)).size).toBe(ACCENT_PRESETS.length);
    for (const preset of ACCENT_PRESETS) expect(normalizeHex(preset.color)).toBe(preset.color);
  });
});
