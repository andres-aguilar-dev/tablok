// Production safety: tells whether SQL can change data or structure (pure helpers)

/** What running some SQL can do */
export type WriteRisk = {
  /** Some statement may change data, structure or permissions */
  writes: boolean;
  /** Some statement can hit every row or object: UPDATE / DELETE without WHERE, DROP, TRUNCATE */
  destructive: boolean;
};

/** Statements that only read (or only change the session), by their first keyword */
const READ_ONLY = new Set(["SELECT", "SHOW", "DESCRIBE", "DESC", "VALUES", "TABLE", "USE", "SET", "EXPLAIN"]);
/** Transaction control and batch separators: change nothing by themselves */
const NEUTRAL = new Set(["BEGIN", "START", "COMMIT", "ROLLBACK", "END", "SAVEPOINT", "RELEASE", "GO"]);
const WRITE_KEYWORDS = /\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|INTO)\b/;

/**
 * Blanks comments, string literals and quoted identifiers (keeping the length), so keywords inside
 * them don't count: `-- DELETE`, `'DROP'`, `"update"`, `[delete]`, `$$ ... $$`
 */
export function stripLiterals(sql: string): string {
  return sql.replace(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|\[[^\]]*(?:\]|$)|`[^`]*(?:`|$)|(\$[A-Za-z_]*\$)[\s\S]*?(?:\1|$)/g,
    (match) => " ".repeat(match.length),
  );
}

/** Whether one statement (already stripped, uppercase) may write, and whether it's destructive */
function statementRisk(statement: string): WriteRisk {
  const first = statement.match(/^[A-Z_]+/)?.[0] ?? "";
  if (!first || NEUTRAL.has(first)) return { writes: false, destructive: false };
  const hasWhere = /\bWHERE\b/.test(statement);
  if (first === "DROP" || first === "TRUNCATE") return { writes: true, destructive: true };
  if (first === "UPDATE" || first === "DELETE") return { writes: true, destructive: !hasWhere };
  if (first === "EXPLAIN") {
    // EXPLAIN ANALYZE runs the statement it explains
    if (!/^EXPLAIN\s*(\(.*\bANALYZE\b|ANALYZE\b)/.test(statement)) return { writes: false, destructive: false };
    return statementRisk(statement.replace(/^EXPLAIN\s*(\([^)]*\)|ANALYZE(\s+VERBOSE)?)\s*/, ""));
  }
  if (first === "PRAGMA") return { writes: statement.includes("="), destructive: false };
  if (first === "WITH") {
    // A CTE can wrap a write: WITH x AS (...) DELETE FROM t ...
    const writes = WRITE_KEYWORDS.test(statement);
    const unbounded = /\b(UPDATE|DELETE)\b/.test(statement) && !hasWhere;
    return { writes, destructive: writes && unbounded };
  }
  // SELECT ... INTO creates a table (Postgres, SQL Server)
  if (first === "SELECT") return { writes: /\bINTO\b/.test(statement), destructive: false };
  if (READ_ONLY.has(first)) return { writes: false, destructive: false };
  // INSERT, CREATE, ALTER, GRANT, EXEC, CALL, COPY…: anything else may write
  return { writes: true, destructive: false };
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
