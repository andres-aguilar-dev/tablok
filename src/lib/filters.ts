// Table filters: the rows of the filter bar and the WHERE they become (pure helpers)
import type { ColumnCategory, Engine } from "../api/api";
import type { MessageKey } from "../i18n";
import { quoteIdent } from "./sql";

export type FilterOp =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "notContains"
  | "startsWith"
  | "endsWith"
  | "in"
  | "isNull"
  | "notNull";

/** One row of the filter bar: `column op value` */
export type TableFilter = {
  id: string;
  column: string;
  op: FilterOp;
  value: string;
  /** A value taken from a cell: used exactly as it is (even empty) and not checked against the column */
  exact?: boolean;
};

/** Operators in the order the bar lists them; `valueless` ones take no value */
export const FILTER_OPS: { value: FilterOp; label: MessageKey; valueless?: boolean }[] = [
  { value: "eq", label: "query.opEq" },
  { value: "neq", label: "query.opNeq" },
  { value: "gt", label: "query.opGt" },
  { value: "gte", label: "query.opGte" },
  { value: "lt", label: "query.opLt" },
  { value: "lte", label: "query.opLte" },
  { value: "contains", label: "query.opContains" },
  { value: "notContains", label: "query.opNotContains" },
  { value: "startsWith", label: "query.opStartsWith" },
  { value: "endsWith", label: "query.opEndsWith" },
  { value: "in", label: "query.opIn" },
  { value: "isNull", label: "query.opIsNull", valueless: true },
  { value: "notNull", label: "query.opNotNull", valueless: true },
];

const VALUELESS = new Set(FILTER_OPS.filter((op) => op.valueless).map((op) => op.value));

/** Whether the filter takes part in the WHERE: complete, or an operator without a value */
export function isActiveFilter(filter: TableFilter): boolean {
  return Boolean(filter.column) && (VALUELESS.has(filter.op) || filter.exact === true || filter.value.trim() !== "");
}

const NUMBER = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;
const BOOL = /^(true|false|t|f|1|0|yes|no)$/i;

/** A string literal: quotes doubled (N'…' in SQL Server, for Unicode) */
function quote(value: string, engine: Engine): string {
  const escaped = `'${value.replace(/'/g, "''")}'`;
  return engine === "sqlserver" ? `N${escaped}` : escaped;
}

/** The value as SQL: bare only for a number in a number column (or a boolean in a bool one), quoted otherwise */
export function literal(value: string, category: ColumnCategory, engine: Engine): string {
  const text = value.trim();
  if (category === "number" && NUMBER.test(text)) return text;
  if (category === "bool" && BOOL.test(text)) {
    const truthy = /^(true|t|1|yes)$/i.test(text);
    return engine === "postgres" ? (truthy ? "TRUE" : "FALSE") : truthy ? "1" : "0";
  }
  // SQL Server reads '2026-03-05' / '2026-03-05 10:20' in datetime by the login's DATEFORMAT:
  // the forms it always reads the same are 20260305 and 2026-03-05T10:20
  if (category === "datetime" && engine === "sqlserver") {
    const date = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (date) return quote(`${date[1]}${date[2]}${date[3]}`, engine);
    const stamp = text.match(/^(\d{4}-\d{2}-\d{2}) (\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)\s?([+-]\d{2}:?\d{2}|Z)?$/i);
    if (stamp) {
      const time = /^\d:/.test(stamp[2]) ? `0${stamp[2]}` : stamp[2];
      return quote(`${stamp[1]}T${time}${stamp[5] ?? ""}`, engine);
    }
  }
  return quote(value, engine);
}

/** LIKE pattern with `%`, `_` (and `[` in SQL Server) taken literally, escaped with `!` */
function likePattern(value: string, engine: Engine, before: string, after: string): string {
  const special = engine === "sqlserver" ? /[!%_[]/g : /[!%_]/g;
  return `${quote(`${before}${value.replace(special, (char) => `!${char}`)}${after}`, engine)} ESCAPE '!'`;
}

/** The column as text for LIKE: case-insensitive in Postgres (ILIKE), cast when it isn't text */
function likeTarget(column: string, category: ColumnCategory, engine: Engine): { target: string; like: string } {
  // Always cast in Postgres: enums, arrays, inet, xml… come through as "text" and have no ILIKE
  if (engine === "postgres") return { target: `${column}::text`, like: "ILIKE" };
  if (engine === "sqlserver" && category !== "text")
    return { target: `CAST(${column} AS NVARCHAR(MAX))`, like: "LIKE" };
  return { target: column, like: "LIKE" };
}

/** SQL condition of one filter (it must be active) */
function condition(filter: TableFilter, category: ColumnCategory, engine: Engine): string {
  const column = quoteIdent(filter.column, engine);
  // json has no = in Postgres: compared as text
  const compared = engine === "postgres" && category === "json" ? `${column}::text` : column;
  const value = (op: string) => `${compared} ${op} ${literal(filter.value, category, engine)}`;
  const like = (negate: boolean, before: string, after: string) => {
    const { target, like } = likeTarget(column, category, engine);
    return `${target} ${negate ? "NOT " : ""}${like} ${likePattern(filter.value.trim(), engine, before, after)}`;
  };
  switch (filter.op) {
    case "eq":
      return value("=");
    case "neq":
      return value("<>");
    case "gt":
      return value(">");
    case "gte":
      return value(">=");
    case "lt":
      return value("<");
    case "lte":
      return value("<=");
    case "contains":
      return like(false, "%", "%");
    case "notContains":
      return like(true, "%", "%");
    case "startsWith":
      return like(false, "", "%");
    case "endsWith":
      return like(false, "%", "");
    case "in": {
      const values = filter.value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .map((item) => literal(item, category, engine));
      return `${compared} IN (${values.join(", ")})`;
    }
    case "isNull":
      return `${column} IS NULL`;
    case "notNull":
      return `${column} IS NOT NULL`;
  }
}

/**
 * WHERE condition (without the keyword) for the active filters, joined with AND; null without any.
 * `category` gives each column's kind (text when unknown), which decides how values are written.
 */
export function whereClause(
  filters: TableFilter[],
  engine: Engine,
  category: (column: string) => ColumnCategory | undefined,
): string | null {
  const conditions = filters
    .filter(isActiveFilter)
    .filter((filter) => filter.op !== "in" || filter.value.split(",").some((item) => item.trim()))
    .map((filter) => condition(filter, category(filter.column) ?? "text", engine));
  return conditions.length ? conditions.join("\n  AND ") : null;
}

/** Kind of a column from its declared type, for columns not in the last result */
export function categoryOfType(dataType: string): ColumnCategory {
  if (/^bit$|bool/i.test(dataType)) return "bool";
  if (/^uuid$|uniqueidentifier/i.test(dataType)) return "uuid";
  if (/json/i.test(dataType)) return "json";
  if (temporalKind(dataType)) return "datetime";
  // (anchored: interval and point aren't numbers)
  if (
    /^(tiny|small|medium|big)?int(eger|\d)?\b|^(small|big)?serial|^numeric|^decimal|^real\b|^double|^float|^number/i.test(
      dataType,
    )
  )
    return "number";
  return "text";
}

/** Dates and times a filter value can be picked as */
export type TemporalKind = "date" | "datetime" | "time";

/** Whether the declared type is a date, a date with time (timestamp, datetime…) or a time of day */
export function temporalKind(dataType: string): TemporalKind | null {
  const type = dataType.toLowerCase();
  if (/timestamp|datetime/.test(type)) return "datetime";
  if (/^date\b/.test(type)) return "date";
  if (/^time\b|^timetz$/.test(type)) return "time";
  return null;
}

/** A column the filter bar can filter on */
export type FilterColumn = { name: string; category: ColumnCategory; temporal: TemporalKind | null };

/** Problem with a filter's value, as a message key; null when it's fine (or the server decides) */
export type FilterProblem =
  | "query.filterExpectNumber"
  | "query.filterExpectBool"
  | "query.filterExpectUuid"
  | "query.filterExpectDate"
  | "query.filterExpectDateTime"
  | "query.filterExpectTime";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// (SQL Server's datetimeoffset puts a space before it: 2026-01-01 10:00:00 +00:00)
const ZONE = "(\\s?(Z|[+-]\\d{2}(:?\\d{2})?))?";
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// A date alone is fine for a timestamp (midnight)
const DATETIME = new RegExp(`^\\d{4}-\\d{2}-\\d{2}([ T]\\d{1,2}:\\d{2}(:\\d{2}(\\.\\d+)?)?)?${ZONE}$`, "i");
const TIME = new RegExp(`^\\d{1,2}:\\d{2}(:\\d{2}(\\.\\d+)?)?${ZONE}$`, "i");
const LIKE_OPS = new Set<FilterOp>(["contains", "notContains", "startsWith", "endsWith"]);

/** A real calendar day (rejects 2026-02-30) */
function validDay(text: string): boolean {
  const [year, month, day] = text.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** A valid hour and minute (and second) */
function validTime(text: string): boolean {
  const [hour, minute, second = "0"] = text.split(/[^\d.]/).filter(Boolean);
  return Number(hour) < 24 && Number(minute) < 60 && Number(second) < 61;
}

/**
 * Checks a filter's value against its column before running, so a typo shows next to the field
 * instead of as a database error. Text matches (contains…) and text columns take anything.
 */
export function filterProblem(filter: TableFilter, column: FilterColumn | undefined): FilterProblem | null {
  if (!column || filter.exact || !isActiveFilter(filter) || VALUELESS.has(filter.op) || LIKE_OPS.has(filter.op))
    return null;
  const values = (filter.op === "in" ? filter.value.split(",") : [filter.value]).map((v) => v.trim()).filter(Boolean);
  const every = (check: (value: string) => boolean) => values.every(check);
  if (column.temporal === "date" && !every((v) => DATE.test(v) && validDay(v))) return "query.filterExpectDate";
  if (
    column.temporal === "datetime" &&
    !every((v) => DATETIME.test(v) && validDay(v) && validTime(v.slice(11) || "0:0"))
  )
    return "query.filterExpectDateTime";
  if (column.temporal === "time" && !every((v) => TIME.test(v) && validTime(v))) return "query.filterExpectTime";
  if (column.category === "number" && !every((v) => NUMBER.test(v))) return "query.filterExpectNumber";
  if (column.category === "bool" && !every((v) => BOOL.test(v))) return "query.filterExpectBool";
  if (column.category === "uuid" && !every((v) => UUID.test(v))) return "query.filterExpectUuid";
  return null;
}

/** A new filter row on `column`, comparing with = (a random id: restored rows keep theirs) */
export function newFilter(column: string): TableFilter {
  return { id: crypto.randomUUID(), column, op: "eq", value: "" };
}
