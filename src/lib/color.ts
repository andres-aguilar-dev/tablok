// Small color helpers for the theme (accent color, readable text, grid colors)

export type Rgb = { r: number; g: number; b: number };

/** Parses `#rgb` / `#rrggbb` (case-insensitive); anything else is `null` */
export function parseHex(value: string): Rgb | null {
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  const n = Number.parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function toHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b]
    .map((c) =>
      Math.round(Math.min(255, Math.max(0, c)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** Normalizes a color to lowercase `#rrggbb`, or `null` if it isn't a valid hex color */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const rgb = parseHex(value);
  return rgb ? toHex(rgb) : null;
}

/** WCAG relative luminance (0 = black, 1 = white) */
export function luminance({ r, g, b }: Rgb): number {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio between two colors (1 to 21) */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };

/**
 * Text color for content on top of `background`: white while it keeps at least 3:1 contrast
 * (the usual look for buttons and selections), black for light colors such as yellow.
 */
export function readableTextOn(background: string): "#ffffff" | "#000000" {
  const rgb = parseHex(background);
  if (!rgb) return "#ffffff";
  return contrastRatio(rgb, WHITE) >= 3 ? "#ffffff" : "#000000";
}

/** `rgba()` string with the given opacity (0–1) */
export function withAlpha(color: string, alpha: number): string {
  const rgb = parseHex(color);
  if (!rgb) return color;
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`;
}
