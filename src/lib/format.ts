// Number formatting for the UI (pure helpers)
import { currentLocale } from "../i18n";

const UNITS = ["B", "KB", "MB", "GB", "TB", "PB"];

/** Bytes for people: `512 B`, `15 MB`, `1.2 GB` (one decimal below 10 of a unit; the decimal separator follows the language) */
export function formatBytes(bytes: number, locale: string = currentLocale()): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = value < 10 && unit > 0 ? 1 : 0;
  return `${value.toLocaleString(locale, { maximumFractionDigits: digits, minimumFractionDigits: digits })} ${UNITS[unit]}`;
}
