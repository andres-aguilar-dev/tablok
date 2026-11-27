/**
 * The OS the app runs on, from the user agent (WKWebView on macOS, WebView2 on Windows; also
 * works in the browser with `pnpm dev`). macOS keeps ⌘ shortcuts and its own title bar; elsewhere
 * shortcuts use Ctrl and the window has the native title bar.
 */
export type Platform = "mac" | "windows" | "other";

export function detectPlatform(userAgent: string): Platform {
  if (/Windows/i.test(userAgent)) return "windows";
  if (/Macintosh|Mac OS X|iPhone|iPad/i.test(userAgent)) return "mac";
  return "other";
}

export const platform: Platform = detectPlatform(globalThis.navigator?.userAgent ?? "");
export const isMac = platform === "mac";
export const isWindows = platform === "windows";

type Modifiers = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">;

/**
 * The shortcut modifier is held: ⌘ on macOS, Ctrl elsewhere. On Windows AltGr reports Ctrl+Alt,
 * so Ctrl with Alt never counts (it's typing a character).
 */
export function isModKey(event: Modifiers, mac = isMac): boolean {
  return mac ? event.metaKey : event.ctrlKey && !event.altKey;
}

/** Only the shortcut modifier is held (⌘ alone on macOS, Ctrl alone elsewhere), Shift aside */
export function isOnlyModKey(event: Modifiers, mac = isMac): boolean {
  return mac ? event.metaKey && !event.ctrlKey && !event.altKey : event.ctrlKey && !event.metaKey && !event.altKey;
}

/** Label of a shortcut: `⌘↵` / `⌘S` on macOS, `Ctrl+Enter` / `Ctrl+S` elsewhere */
export function shortcutLabel(key: string, mac = isMac): string {
  return mac ? `⌘${key === "Enter" ? "↵" : key}` : `Ctrl+${key}`;
}

/** Label of a shortcut with Shift: `⌘⇧S` on macOS, `Ctrl+Shift+S` elsewhere */
export function shiftShortcutLabel(key: string, mac = isMac): string {
  return mac ? `⌘⇧${key}` : `Ctrl+Shift+${key}`;
}

/** Label of the zoom in / out shortcuts: `⌘+ / ⌘−` on macOS, `Ctrl+ / Ctrl−` elsewhere */
export function zoomShortcutsLabel(mac = isMac): string {
  return mac ? "⌘+ / ⌘−" : "Ctrl+ / Ctrl−";
}

/**
 * A name that is valid as a file name everywhere (Windows is the strictest): characters it forbids
 * become `_`, and trailing dots or spaces are dropped. Empty names get `fallback`.
 */
export function safeFileName(name: string, fallback = "result"): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it removes
  const safe = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  return safe.trim() ? safe : fallback;
}

/** Where saved passwords live */
export function passwordStoreName(current: Platform = platform): string {
  if (current === "mac") return "Keychain";
  if (current === "windows") return "Credential Manager";
  return "the system keychain";
}
