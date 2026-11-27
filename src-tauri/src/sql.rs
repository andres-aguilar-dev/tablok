//! Lightweight analysis of the editor's SQL: splitting statements and telling whether it is a SELECT
//! (capped on the server) or a script (executed as-is).

use crate::model::Engine;

/// "Code" characters with their position: anything inside strings, quoted identifiers
/// and comments is replaced with a space.
fn code_chars(sql: &str, engine: Engine) -> Vec<(usize, char)> {
    let chars: Vec<(usize, char)> = sql.char_indices().collect();
    let len = chars.len();
    let at = |i: usize| chars.get(i).map(|&(_, c)| c);
    let mut out = Vec::with_capacity(len);
    let mut i = 0;

    while i < len {
        let (pos, c) = chars[i];
        match c {
            '-' if at(i + 1) == Some('-') => {
                while i < len && chars[i].1 != '\n' {
                    i += 1;
                }
                out.push((pos, ' '));
            }
            '/' if at(i + 1) == Some('*') => {
                // Postgres and SQL Server accept nested comments; in SQLite the first `*/` closes it
                let nested = engine != Engine::Sqlite;
                let mut depth = 1;
                i += 2;
                while i < len && depth > 0 {
                    match (chars[i].1, at(i + 1)) {
                        ('/', Some('*')) if nested => {
                            depth += 1;
                            i += 2;
                        }
                        ('*', Some('/')) => {
                            depth -= 1;
                            i += 2;
                        }
                        _ => i += 1,
                    }
                }
                out.push((pos, ' '));
            }
            // Postgres escape string (E'...'): a backslash escapes the next character
            '\'' if engine == Engine::Postgres && is_escape_prefix(&chars, i) => {
                i = skip_escape_string(&chars, i);
                out.push((pos, ' '));
            }
            '\'' | '"' => {
                i = skip_quoted(&chars, i, c, true);
                out.push((pos, ' '));
            }
            // SQLite brackets can't contain `]` (there is no escape); in SQL Server `]]` is one `]`
            '[' if engine != Engine::Postgres => {
                i = skip_quoted(&chars, i, ']', engine == Engine::Sqlserver);
                out.push((pos, ' '));
            }
            // MySQL-style quoted identifier, also accepted by SQLite
            '`' if engine == Engine::Sqlite => {
                i = skip_quoted(&chars, i, '`', true);
                out.push((pos, ' '));
            }
            '$' if engine == Engine::Postgres => match dollar_tag(&chars, i) {
                Some(tag) => {
                    i = skip_dollar(&chars, i + tag.len(), &tag);
                    out.push((pos, ' '));
                }
                None => {
                    out.push((pos, c));
                    i += 1;
                }
            },
            _ => {
                out.push((pos, c));
                i += 1;
            }
        }
    }
    out
}

/// Skips a literal that starts at `start` and ends with `close` (with `doubled`, a doubled closer is an escape).
/// Returns the next index.
fn skip_quoted(chars: &[(usize, char)], start: usize, close: char, doubled: bool) -> usize {
    let mut i = start + 1;
    while i < chars.len() {
        if chars[i].1 == close {
            if doubled && chars.get(i + 1).map(|&(_, c)| c) == Some(close) {
                i += 2;
                continue;
            }
            return i + 1;
        }
        i += 1;
    }
    i
}

/// Whether the quote at `i` opens a Postgres escape string: preceded by a standalone `E`/`e`
fn is_escape_prefix(chars: &[(usize, char)], i: usize) -> bool {
    let is_word = |c: char| c.is_alphanumeric() || c == '_' || c == '$';
    i >= 1 && matches!(chars[i - 1].1, 'E' | 'e') && (i < 2 || !is_word(chars[i - 2].1))
}

/// Skips an `E'...'` literal starting at the quote. Returns the next index.
fn skip_escape_string(chars: &[(usize, char)], start: usize) -> usize {
    let mut i = start + 1;
    while i < chars.len() {
        match chars[i].1 {
            '\\' => i += 2,
            '\'' if chars.get(i + 1).map(|&(_, c)| c) == Some('\'') => i += 2,
            '\'' => return i + 1,
            _ => i += 1,
        }
    }
    i.min(chars.len())
}

/// Postgres `$tag$` (the tag may be empty: `$$`)
fn dollar_tag(chars: &[(usize, char)], start: usize) -> Option<String> {
    let mut tag = String::from("$");
    let mut i = start + 1;
    while let Some(&(_, c)) = chars.get(i) {
        if c == '$' {
            tag.push('$');
            return Some(tag);
        }
        let valid = c == '_' || c.is_alphabetic() || (c.is_ascii_digit() && tag.len() > 1);
        if !valid {
            return None;
        }
        tag.push(c);
        i += 1;
    }
    None
}

fn skip_dollar(chars: &[(usize, char)], start: usize, tag: &str) -> usize {
    let tag: Vec<char> = tag.chars().collect();
    let mut i = start;
    while i < chars.len() {
        if chars[i..]
            .iter()
            .take(tag.len())
            .map(|&(_, c)| c)
            .eq(tag.iter().copied())
        {
            return i + tag.len();
        }
        i += 1;
    }
    i
}

/// Splits the text into statements on `;` (ignoring those inside strings or comments).
/// Drops statements that contain only whitespace or comments.
pub fn split_statements(sql: &str, engine: Engine) -> Vec<String> {
    let mut statements = Vec::new();
    let mut start = 0;
    let mut has_code = false;
    let mut trigger = TriggerBody::default();
    let mut word = String::new();

    for (pos, c) in code_chars(sql, engine) {
        if c.is_alphanumeric() || c == '_' {
            word.push(c.to_ascii_uppercase());
        } else if !word.is_empty() {
            trigger.word(&std::mem::take(&mut word));
        }
        if c == ';' && !(engine == Engine::Sqlite && trigger.is_open()) {
            if has_code {
                statements.push(sql[start..pos].trim().to_string());
            }
            start = pos + 1;
            has_code = false;
            trigger = TriggerBody::default();
        } else if !c.is_whitespace() {
            has_code = true;
        }
    }
    if has_code {
        statements.push(sql[start..].trim().to_string());
    }
    statements
}

/// Tracks a SQLite `CREATE [TEMP] TRIGGER … BEGIN … END`, whose body has its own `;`-terminated
/// statements: the trigger only ends at the `;` after the `END` that closes the body (not one
/// that closes a `CASE`).
#[derive(Default)]
struct TriggerBody {
    /// Words seen so far, while still telling whether this is a CREATE TRIGGER
    leading: u8,
    is_trigger: bool,
    began: bool,
    case_depth: u32,
    ended: bool,
}

impl TriggerBody {
    fn word(&mut self, word: &str) {
        if !self.is_trigger {
            // CREATE [TEMP | TEMPORARY] TRIGGER
            self.leading = match (self.leading, word) {
                (0, "CREATE") => 1,
                (1, "TEMP" | "TEMPORARY") => 2,
                (1 | 2, "TRIGGER") => {
                    self.is_trigger = true;
                    3
                }
                _ => u8::MAX,
            };
            return;
        }
        match word {
            "CASE" => self.case_depth += 1,
            "BEGIN" if !self.began => self.began = true,
            "END" if self.case_depth > 0 => self.case_depth -= 1,
            "END" if self.began => self.ended = true,
            _ => {}
        }
    }

    /// Inside a trigger whose body hasn't ended: a `;` here belongs to the body
    fn is_open(&self) -> bool {
        self.is_trigger && !self.ended
    }
}

/// Keywords (uppercased) that are outside parentheses
fn top_level_words(statement: &str, engine: Engine) -> Vec<String> {
    let mut words = Vec::new();
    let mut depth = 0i32;
    let mut current = String::new();

    for (_, c) in code_chars(statement, engine) {
        if c.is_alphanumeric() || c == '_' {
            if depth == 0 {
                current.push(c.to_ascii_uppercase());
            }
            continue;
        }
        if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
        match c {
            '(' => depth += 1,
            ')' => depth -= 1,
            _ => {}
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

/// Keyword of the main statement (uppercased): the first word, or in a WITH the first statement after the CTEs
fn main_word(words: &[String]) -> Option<&str> {
    let first = words.first()?;
    match first.as_str() {
        "WITH" => words
            .iter()
            .skip(1)
            .find(|w| {
                matches!(
                    w.as_str(),
                    "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "MERGE" | "VALUES" | "TABLE" | "REPLACE"
                )
            })
            .map(String::as_str),
        other => Some(other),
    }
}

/// Whether the statement changes rows (INSERT, UPDATE, DELETE, MERGE, SQLite's REPLACE), even after a WITH
pub fn is_dml(statement: &str, engine: Engine) -> bool {
    let words = top_level_words(statement, engine);
    matches!(
        main_word(&words),
        Some("INSERT" | "UPDATE" | "DELETE" | "MERGE" | "REPLACE")
    )
}

/// Whether it is a read query that can be capped on the server
pub fn is_select(statement: &str, engine: Engine) -> bool {
    let words = top_level_words(statement, engine);
    let main = main_word(&words);
    let readable = matches!(
        (main, engine),
        (Some("SELECT"), _) | (Some("VALUES"), Engine::Postgres | Engine::Sqlite) | (Some("TABLE"), Engine::Postgres)
    );
    // SELECT ... INTO creates a table
    readable && !words.iter().any(|w| w == "INTO")
}

/// First word of the statement (to decide how to run a script on SQL Server)
pub fn first_word(statement: &str, engine: Engine) -> String {
    top_level_words(statement, engine)
        .into_iter()
        .next()
        .unwrap_or_default()
}

/// Splits a SQL Server script on `GO` lines (the SSMS batch separator)
pub fn split_go_batches(sql: &str) -> Vec<String> {
    let mut batches = Vec::new();
    let mut current = String::new();
    for line in sql.lines() {
        if line.trim().eq_ignore_ascii_case("go") {
            if !current.trim().is_empty() {
                batches.push(std::mem::take(&mut current));
            }
            current.clear();
        } else {
            current.push_str(line);
            current.push('\n');
        }
    }
    if !current.trim().is_empty() {
        batches.push(current);
    }
    batches
}

pub fn quote_ident(name: &str, engine: Engine) -> String {
    match engine {
        Engine::Postgres | Engine::Sqlite => format!("\"{}\"", name.replace('"', "\"\"")),
        Engine::Sqlserver => format!("[{}]", name.replace(']', "]]")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PG: Engine = Engine::Postgres;
    const MS: Engine = Engine::Sqlserver;
    const LITE: Engine = Engine::Sqlite;

    #[test]
    fn splits_ignoring_strings_and_comments() {
        let sql = "select ';' as a; -- comment; with a semicolon\nselect $$x;y$$; /* a; b */ ;";
        assert_eq!(
            split_statements(sql, PG),
            vec!["select ';' as a", "-- comment; with a semicolon\nselect $$x;y$$"]
        );
        assert_eq!(split_statements("select [a;b] from t", MS), vec!["select [a;b] from t"]);
        assert!(split_statements("  -- nothing\n ; ", PG).is_empty());
    }

    #[test]
    fn detects_selects() {
        assert!(is_select("SELECT * FROM users", PG));
        assert!(is_select("with x as (delete from t returning *) select * from x", PG));
        assert!(!is_select("(select 1)", PG));
        assert!(!is_select("with x as (select 1) delete from t", PG));
        assert!(!is_select("select * into new_table from t", MS));
        assert!(!is_select("update t set a = (select 1)", MS));
        assert!(is_select("values (1), (2)", PG));
        assert!(!is_select("values (1)", MS));
        assert!(is_select("select 'into' from t", PG));
    }

    #[test]
    fn splits_go_batches() {
        let batches = split_go_batches("create table a(x int)\nGO\n  go  \nselect 1\n");
        assert_eq!(batches.len(), 2);
    }

    #[test]
    fn keeps_escaped_quotes_inside_literals() {
        assert_eq!(
            split_statements("select 'it''s; fine'; select 2", PG),
            vec!["select 'it''s; fine'", "select 2"]
        );
        assert_eq!(
            split_statements(r#"select "a "";b" from t; select 2"#, PG),
            vec![r#"select "a "";b" from t"#, "select 2"]
        );
        assert_eq!(
            split_statements("select [a]];b] from t; select 2", MS),
            vec!["select [a]];b] from t", "select 2"]
        );
        assert_eq!(
            split_statements(r#"select "a;b" from t"#, MS),
            vec![r#"select "a;b" from t"#]
        );
    }

    #[test]
    fn brackets_only_quote_in_sql_server() {
        // In Postgres `[` is array syntax, not a quoted identifier
        assert_eq!(
            split_statements("select a[1]; select 2", PG),
            vec!["select a[1]", "select 2"]
        );
        assert_eq!(split_statements("select [x;y]", MS).len(), 1);
    }

    #[test]
    fn handles_nested_and_unterminated_comments() {
        assert_eq!(
            split_statements("/* a /* b; */ still; comment */ select 1; select 2", PG).len(),
            2
        );
        assert_eq!(
            split_statements("/* a /* b; */ still; comment */ select 1; select 2", PG)[1],
            "select 2"
        );
        // An unterminated comment or string swallows the rest instead of splitting inside it
        assert!(split_statements("/* open ; select 1", PG).is_empty());
        assert_eq!(
            split_statements("select 'open; select 2", PG),
            vec!["select 'open; select 2"]
        );
        // A comment at the end of the line doesn't hide the next line
        assert_eq!(
            split_statements("select 1 -- one;\n; select 2", MS),
            vec!["select 1 -- one;", "select 2"]
        );
    }

    #[test]
    fn understands_postgres_dollar_quoting() {
        let function =
            "create function f() returns int as $body$ begin return 1; end; $body$ language plpgsql; select f()";
        assert_eq!(split_statements(function, PG).len(), 2);
        // A different tag inside doesn't close the literal
        assert_eq!(
            split_statements("select $a$ $b$ ; $b$ ; $a$; select 2", PG),
            vec!["select $a$ $b$ ; $b$ ; $a$", "select 2"]
        );
        // `$1` is a parameter and `x$y` an identifier, not the start of a literal
        assert_eq!(
            split_statements("select $1; select 2", PG),
            vec!["select $1", "select 2"]
        );
        assert_eq!(
            split_statements("select x$y; select 2", PG),
            vec!["select x$y", "select 2"]
        );
        // SQL Server has no dollar quoting
        assert_eq!(
            split_statements("select '$$'; select 2", MS),
            vec!["select '$$'", "select 2"]
        );
    }

    #[test]
    fn splits_text_with_multibyte_characters() {
        assert_eq!(
            split_statements("select 'ñ;é' as año; select '😀'", PG),
            vec!["select 'ñ;é' as año", "select '😀'"]
        );
        assert_eq!(
            split_statements("select 1;;; select 2;", PG),
            vec!["select 1", "select 2"]
        );
    }

    #[test]
    fn detects_more_selects() {
        assert!(is_select("SELECT 1 UNION ALL SELECT 2", PG));
        assert!(is_select("with recursive r as (select 1) select * from r", PG));
        assert!(is_select("select * from t for update", PG));
        assert!(is_select("table users", PG));
        assert!(!is_select("table users", MS));
        assert!(!is_select("insert into t select 1", PG));
        assert!(!is_select("explain select 1", PG));
        assert!(!is_select("with a as (select 1) insert into t select * from a", PG));
        // INTO hidden in strings, quoted identifiers or comments doesn't count
        assert!(is_select(r#"select x as "into" from t"#, PG));
        assert!(is_select("select [into] from t", MS));
        assert!(is_select("select 1 -- into\n", MS));
        // `into_x` is a different word
        assert!(is_select("select into_x from t", PG));
        assert!(!is_select("", PG));
        assert!(!is_select("-- only a comment", PG));
    }

    #[test]
    fn reads_the_first_word() {
        assert_eq!(
            first_word("  -- note\n /* x */ create proc p as select 1", MS),
            "CREATE"
        );
        assert_eq!(first_word("(select 1)", PG), "");
        assert_eq!(first_word("", MS), "");
        assert_eq!(first_word("exec sp_who", MS), "EXEC");
    }

    #[test]
    fn go_batches_keep_their_text() {
        let batches =
            split_go_batches("create table a(x int)\r\ngo\r\ninsert into a values (1)\nselect * from a\n\nGO\n\n");
        assert_eq!(
            batches,
            vec![
                "create table a(x int)\n",
                "insert into a values (1)\nselect * from a\n\n"
            ]
        );
        // GO must be alone on its line
        assert_eq!(split_go_batches("select 1 go\nselect 'GO'").len(), 1);
        assert_eq!(split_go_batches("select 1\ngoto_label:\n").len(), 1);
        assert!(split_go_batches("GO\n  \nGO").is_empty());
    }

    #[test]
    fn always_quotes_identifiers() {
        assert_eq!(quote_ident("users", PG), "\"users\"");
        assert_eq!(quote_ident("My \"Table\"", PG), "\"My \"\"Table\"\"\"");
        assert_eq!(quote_ident("users", MS), "[users]");
        assert_eq!(quote_ident("a]b[c", MS), "[a]]b[c]");
        // Escaping keeps an injection attempt inside the identifier
        assert_eq!(quote_ident("x]; drop table t; --", MS), "[x]]; drop table t; --]");
    }

    #[test]
    fn handles_backslash_escapes_in_postgres_escape_strings() {
        assert_eq!(
            split_statements(r"select E'a\'; b' from t", PG),
            vec![r"select E'a\'; b' from t"]
        );
        assert_eq!(
            split_statements(r"select E'\''; delete from t", PG),
            vec![r"select E'\''", "delete from t"]
        );
        assert_eq!(
            split_statements(r"select e'x\\'; select 1", PG),
            vec![r"select e'x\\'", "select 1"]
        );
        // A plain string after an identifier ending in E is not an escape string
        assert_eq!(
            split_statements(r"select name'a\'; select 1", PG),
            vec![r"select name'a\'", "select 1"]
        );
        // SQL Server has no escape strings
        assert_eq!(
            split_statements(r"select E'a\'; select 1", MS),
            vec![r"select E'a\'", "select 1"]
        );
    }

    #[test]
    fn understands_sqlite_quoting() {
        // Every SQLite quoting style keeps its `;` inside
        assert_eq!(
            split_statements(r#"select 'a;b', "c;d", [e;f], `g;h` from t; select 2"#, LITE),
            vec![r#"select 'a;b', "c;d", [e;f], `g;h` from t"#, "select 2"]
        );
        assert_eq!(
            split_statements("select 'it''s; ok', `a``;b`; select 2", LITE),
            vec!["select 'it''s; ok', `a``;b`", "select 2"]
        );
        // Brackets have no escape in SQLite: the first `]` closes them
        assert_eq!(split_statements("select [a]]; select 2", LITE).len(), 2);
        // No dollar quoting or escape strings
        assert_eq!(
            split_statements(r"select $$a; select E'\'; select 2", LITE),
            vec!["select $$a", r"select E'\'", "select 2"]
        );
        // Backticks only quote in SQLite
        assert_eq!(split_statements("select `a;b`", PG).len(), 2);
        assert_eq!(quote_ident("users", LITE), "\"users\"");
        assert_eq!(quote_ident("a\"b", LITE), "\"a\"\"b\"");
    }

    #[test]
    fn sqlite_comments_do_not_nest() {
        assert_eq!(
            split_statements("/* a /* b */ select 1; -- c; d\nselect 2", LITE),
            vec!["/* a /* b */ select 1", "-- c; d\nselect 2"]
        );
        // An unterminated comment runs to the end of the text
        assert_eq!(split_statements("select 1; /* open; select 2", LITE), vec!["select 1"]);
    }

    #[test]
    fn keeps_sqlite_trigger_bodies_together() {
        let script = "create table t(a, b);
            CREATE TEMP TRIGGER trg AFTER INSERT ON t WHEN new.a > 0 BEGIN
                update t set b = case when new.a > 1 then 'many' else 'one' end where rowid = new.rowid;
                insert into log values ('end;');
            END;
            insert into t values (1, null)";
        let statements = split_statements(script, LITE);
        assert_eq!(statements.len(), 3, "{statements:#?}");
        assert!(statements[1].starts_with("CREATE TEMP TRIGGER") && statements[1].ends_with("END"));
        assert_eq!(statements[2], "insert into t values (1, null)");
        // A column named like a keyword, or an END in a CASE before BEGIN, doesn't end it early
        assert_eq!(
            split_statements(
                "create trigger x before delete on t when case when old.a then 1 end begin select end_date; end; select 1",
                LITE
            )
            .len(),
            2
        );
        // Outside SQLite (or outside a trigger) the `;` still splits
        assert_eq!(split_statements("select 1; begin; end; select 2", LITE).len(), 4);
    }

    #[test]
    fn detects_sqlite_selects() {
        assert!(is_select("select * from t", LITE));
        assert!(is_select("with x as (select 1) select * from x", LITE));
        assert!(is_select("values (1), (2)", LITE));
        assert!(!is_select("table t", LITE));
        assert!(!is_select("pragma table_info(t)", LITE));
        assert!(!is_select("with x as (select 1) delete from t", LITE));
        assert!(is_select("select [into], `into` from t", LITE));
    }

    #[test]
    fn detects_statements_that_change_rows() {
        assert!(is_dml("insert into t values (1)", LITE));
        assert!(is_dml("REPLACE INTO t VALUES (1)", LITE));
        assert!(is_dml("with x as (select 1) update t set a = 1", LITE));
        assert!(is_dml("delete from t", PG));
        assert!(!is_dml("create table t (a)", LITE));
        assert!(!is_dml("select * from t", LITE));
        assert!(!is_dml("-- insert\nselect 1", LITE));
        assert!(!is_dml("", LITE));
    }
}
