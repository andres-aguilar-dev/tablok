import { describe, expect, it } from "vitest";

import {
  detectPlatform,
  isModKey,
  isOnlyModKey,
  passwordStoreName,
  safeFileName,
  shiftShortcutLabel,
  shortcutLabel,
  zoomShortcutsLabel,
} from "./platform";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

const keys = (pressed: Partial<Record<"metaKey" | "ctrlKey" | "altKey", boolean>>) => ({
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...pressed,
});

describe("detectPlatform", () => {
  it("recognizes the webviews' user agents", () => {
    expect(detectPlatform(MAC)).toBe("mac");
    expect(detectPlatform(WINDOWS)).toBe("windows");
    expect(detectPlatform(LINUX)).toBe("other");
    expect(detectPlatform("")).toBe("other");
  });
});

describe("modifier keys", () => {
  it("uses ⌘ on macOS, as before", () => {
    expect(isModKey(keys({ metaKey: true }), true)).toBe(true);
    expect(isModKey(keys({ ctrlKey: true }), true)).toBe(false);
    expect(isOnlyModKey(keys({ metaKey: true }), true)).toBe(true);
    expect(isOnlyModKey(keys({ metaKey: true, ctrlKey: true }), true)).toBe(false);
    expect(isOnlyModKey(keys({ metaKey: true, altKey: true }), true)).toBe(false);
  });

  it("uses Ctrl elsewhere, ignoring AltGr (Ctrl+Alt)", () => {
    expect(isModKey(keys({ ctrlKey: true }), false)).toBe(true);
    expect(isModKey(keys({ metaKey: true }), false)).toBe(false);
    expect(isModKey(keys({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isOnlyModKey(keys({ ctrlKey: true }), false)).toBe(true);
    expect(isOnlyModKey(keys({ ctrlKey: true, metaKey: true }), false)).toBe(false);
    expect(isOnlyModKey(keys({ ctrlKey: true, altKey: true }), false)).toBe(false);
  });
});

describe("labels", () => {
  it("shows the platform's shortcuts", () => {
    expect(shortcutLabel("Enter", true)).toBe("⌘↵");
    expect(shortcutLabel("S", true)).toBe("⌘S");
    expect(shortcutLabel("Enter", false)).toBe("Ctrl+Enter");
    expect(shortcutLabel("S", false)).toBe("Ctrl+S");
    expect(shiftShortcutLabel("S", true)).toBe("⌘⇧S");
    expect(shiftShortcutLabel("S", false)).toBe("Ctrl+Shift+S");
  });

  it("shows the zoom shortcuts", () => {
    expect(zoomShortcutsLabel(true)).toBe("⌘+ / ⌘−");
    expect(zoomShortcutsLabel(false)).toBe("Ctrl+ / Ctrl−");
  });

  it("makes names safe as file names", () => {
    expect(safeFileName("users")).toBe("users");
    expect(safeFileName('a/b\\c:d*e?"f<g>h|i')).toBe("a_b_c_d_e__f_g_h_i");
    expect(safeFileName("name. ")).toBe("name");
    expect(safeFileName("año 2024")).toBe("año 2024");
    expect(safeFileName("...")).toBe("result");
    expect(safeFileName("")).toBe("result");
  });

  it("names the password store", () => {
    expect(passwordStoreName("mac")).toBe("Keychain");
    expect(passwordStoreName("windows")).toBe("Credential Manager");
  });
});
