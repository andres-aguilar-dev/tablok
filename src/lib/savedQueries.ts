/** The parts of a tab the saved-query helpers look at */
type TabLike = {
  title: string;
  sql: string;
  table?: { name: string };
  /** The saved query the tab was opened from (or saved as) */
  savedQueryId?: string;
  /** SQL of that saved query when the tab was linked or last saved */
  savedSql?: string;
};

/** Automatic title of a new query tab, in either language ("Query 3", "Consulta 3") */
const AUTOMATIC_TITLE = /^(Query|Consulta) \d+$/;

/** Longest suggested name */
const NAME_LENGTH = 60;

function shorten(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

/** A tab linked to a saved query whose SQL differs from the saved one (exact text, whitespace included) */
export function isLinkedDirty(tab: TabLike): boolean {
  return Boolean(tab.savedQueryId) && tab.sql !== (tab.savedSql ?? "");
}

/**
 * Name proposed when saving a tab's SQL: a leading `-- comment`, else the tab's own title (a table, a
 * saved query, or a title other than the automatic "Query N" / "Consulta N"), else the first line of the SQL.
 */
export function suggestQueryName(tab: TabLike): string {
  const lines = tab.sql
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const comment = lines[0]?.match(/^--+\s*(.+)$/)?.[1]?.trim();
  if (comment) return shorten(comment, NAME_LENGTH);
  if (tab.table || tab.savedQueryId || !AUTOMATIC_TITLE.test(tab.title)) return tab.title;
  const first = lines.find((line) => !line.startsWith("--"));
  if (first) return shorten(first.replace(/\s+/g, " ").replace(/;$/, ""), NAME_LENGTH);
  return tab.title;
}

/** The first `lines` non-empty lines of the SQL (each at most 80 characters), with "…" if there's more */
export function sqlPreview(sql: string, lines = 6): string {
  const all = sql
    .trim()
    .split("\n")
    .filter((line) => line.trim());
  const shown = all.slice(0, lines).map((line) => shorten(line.trimEnd(), 80));
  return all.length > lines ? `${shown.join("\n")}\n…` : shown.join("\n");
}
