// Production safety: tells whether SQL can change data or structure (pure helpers)

/** What running some SQL can do */
export type WriteRisk = {
  /** Some statement may change data, structure or permissions */
  writes: boolean;
  /** Some statement can hit every row or object: UPDATE / DELETE without WHERE, DROP, TRUNCATE */
  destructive: boolean;
};

/**
 * Statements that only read (or only change the session), by their first keyword. A statement is
 * read-only when it starts with one of these and no write keyword appears anywhere in it (T-SQL
 * batches don't need semicolons: `SELECT 1 DELETE FROM t` is two statements).
 */
const READ_ONLY = new Set([
  "SELECT",
  "WITH",
  "SHOW",
  "DESCRIBE",
  "DESC",
  "VALUES",
  "TABLE",
  "USE",
  "SET",
  "EXPLAIN",
  "PRAGMA",
]);
/** Transaction control and batch separators: change nothing by themselves */
const NEUTRAL = new Set(["BEGIN", "START", "COMMIT", "ROLLBACK", "END", "SAVEPOINT", "RELEASE", "GO"]);
/**
 * Keywords that write anywhere they appear. `REPLACE(` (the string function) and `FOR UPDATE`
 * (a locking read) aren't writes by themselves.
 */
const WRITE =
  /(?<!\bFOR\s+(?:NO\s+KEY\s+)?)\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|DROP|TRUNCATE|ALTER|CREATE|EXEC|EXECUTE|CALL|GRANT|REVOKE|DENY|COPY|RENAME|VACUUM|REINDEX|CLUSTER|COMMENT|ATTACH|DETACH|LOCK|REFRESH|IMPORT|BULK|INTO|REPLACE(?!\s*\())\b/;
// (not the ON UPDATE / ON DELETE actions of a foreign key)
const UNBOUNDED =
  /(?<!\bFOR\s+(?:NO\s+KEY\s+)?)\b(UPDATE|DELETE)\b(?!\s+(CASCADE|RESTRICT|NO\s+ACTION|SET\s+(NULL|DEFAULT)))/g;

/**
 * Blanks comments, string literals and quoted identifiers (keeping the length), so keywords inside
 * them don't count: `-- DELETE`, `'DROP'`, `E'it\'s'`, `"update"`, `[delete]`, `$$ ... $$`
 */
export function stripLiterals(sql: string): string {
  return sql.replace(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|\b[eE]'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|\[[^\]]*(?:\]|$)|`[^`]*(?:`|$)|(\$[A-Za-z_]*\$)[\s\S]*?(?:\1|$)/g,
    (match) => " ".repeat(match.length),
  );
}

/** Whether one statement or batch (already stripped, uppercase) may write, and whether it's destructive */
function statementRisk(statement: string): WriteRisk {
  const first = statement.match(/^[A-Z_]+/)?.[0];
  // Something that doesn't start with a keyword (`[dbo].[purge]`, a procedure call…) may do anything
  if (first === undefined) return { writes: true, destructive: false };
  const drops = /\b(DROP|TRUNCATE)\b/.test(statement);
  // The last UPDATE / DELETE needs a WHERE after it
  const unbounded = [...statement.matchAll(UNBOUNDED)].some((match) => !/\bWHERE\b/.test(statement.slice(match.index)));
  if (WRITE.test(statement)) return { writes: true, destructive: drops || unbounded };
  if (first === "PRAGMA") {
    // PRAGMA name = value, or PRAGMA name(value) setting a number / mode
    const sets = statement.includes("=") || /^PRAGMA\s+\w+(\.\w+)?\s*\(\s*(-?\d+|[A-Z]+)\s*\)/.test(statement);
    return {
      writes: sets && !/^PRAGMA\s+(\w+\.)?(TABLE_X?INFO|INDEX_X?INFO|INDEX_LIST|FOREIGN_KEY_LIST)\b/.test(statement),
      destructive: false,
    };
  }
  if (first === "EXPLAIN" || READ_ONLY.has(first) || NEUTRAL.has(first)) return { writes: false, destructive: false };
  // Anything else (IF, DECLARE, DO…) may write
  return { writes: true, destructive: drops };
}

/** What the SQL (one or more statements) can do when run */
export function writeRisk(sql: string): WriteRisk {
  const statements = stripLiterals(sql)
    .toUpperCase()
    .split(/;|^\s*GO\s*$/m)
    .map((statement) => statement.trim().replace(/^\(+\s*/, ""))
    .filter(Boolean);
  return statements.reduce<WriteRisk>(
    (risk, statement) => {
      const next = statementRisk(statement);
      return { writes: risk.writes || next.writes, destructive: risk.destructive || next.destructive };
    },
    { writes: false, destructive: false },
  );
}
