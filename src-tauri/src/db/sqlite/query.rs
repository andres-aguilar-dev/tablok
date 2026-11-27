use std::time::Instant;

use rusqlite::fallible_iterator::FallibleIterator;
use rusqlite::types::Type;
use rusqlite::{Batch, Connection, Statement};

use super::SqliteCancel;
use super::values::{declared_category, display_value, storage_name, value_category};
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql;

type Rows = Vec<Vec<Option<String>>>;

/// Runs the editor's SQL one statement at a time, split by SQLite's own parser (so trigger
/// bodies, comments and every quoting style are handled exactly as SQLite does). Statements that
/// return rows (SELECT, PRAGMA, EXPLAIN, RETURNING…) read at most `limit` rows and the last of
/// them is the result; the others report their affected rows. A single SELECT shows only its rows.
pub(super) fn run(
    conn: &Connection,
    cancel: &SqliteCancel,
    sql_text: &str,
    single_select: bool,
    limit: usize,
) -> AppResult<QueryResult> {
    let started = Instant::now();
    let mut result: Option<(Vec<ResultColumn>, Rows, bool)> = None;
    let mut affected = 0u64;
    let mut messages = Vec::new();
    let mut batch = Batch::new(conn, sql_text);
    let mut index = 0;

    while let Some(mut statement) = batch.next()? {
        cancel.check()?;
        index += 1;
        if statement.column_count() > 0 {
            let (columns, rows, has_more) = read_rows(&mut statement, limit, cancel)?;
            let more = if has_more { "+" } else { "" };
            messages.push(format!("Statement {index}: {}{more} row(s)", rows.len()));
            result = Some((columns, rows, has_more));
        } else {
            let text = statement.expanded_sql().unwrap_or_default();
            statement.execute([])?;
            // `changes()` keeps the count of the last INSERT/UPDATE/DELETE: only meaningful after one
            if sql::is_dml(&text, Engine::Sqlite) {
                let count = conn.changes();
                affected += count;
                messages.push(format!("Statement {index}: {count} row(s)"));
            } else {
                messages.push(format!("Statement {index}: executed"));
            }
        }
    }
    if index == 0 {
        return Err(AppError::msg("Nothing to run"));
    }

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let (kind, columns, rows, has_more) = match result {
        Some((columns, rows, has_more)) => ("rows", columns, rows, has_more),
        None => ("command", Vec::new(), Vec::new(), false),
    };
    if single_select && kind == "rows" {
        return Ok(QueryResult {
            kind,
            columns,
            rows,
            has_more,
            rows_affected: None,
            elapsed_ms,
            messages: Vec::new(),
        });
    }
    Ok(QueryResult {
        kind,
        columns,
        rows,
        has_more,
        rows_affected: Some(affected),
        elapsed_ms,
        messages,
    })
}

/// Steps through at most `limit + 1` rows (the extra one only tells that there are more) and
/// stops there: the rest of the result is never computed
fn read_rows(
    statement: &mut Statement<'_>,
    limit: usize,
    cancel: &SqliteCancel,
) -> AppResult<(Vec<ResultColumn>, Rows, bool)> {
    let declared: Vec<Option<String>> = statement
        .columns()
        .map(|column| column.decl_type().map(str::to_string))
        .collect();
    let names: Vec<String> = statement.column_names().map(str::to_string).collect();
    let sources: Vec<Option<ColumnSource>> = statement
        .columns_with_metadata()
        .map(
            |meta| match (meta.database_name(), meta.table_name(), meta.origin_name()) {
                (Some(schema), Some(table), Some(column)) => Some(ColumnSource {
                    schema: schema.to_string(),
                    table: table.to_string(),
                    column: column.to_string(),
                }),
                _ => None,
            },
        )
        .collect();
    let categories: Vec<Option<&'static str>> = declared
        .iter()
        .map(|declared| declared.as_deref().and_then(declared_category))
        .collect();
    let bools: Vec<bool> = categories.iter().map(|c| *c == Some("bool")).collect();

    let count = names.len();
    // Storage class of each column's first non-NULL value
    let mut storage: Vec<Option<Type>> = vec![None; count];
    let mut rows = Vec::new();
    let mut has_more = false;
    let mut cursor = statement.query([])?;
    while let Some(row) = cursor.next()? {
        if rows.len() == limit {
            has_more = true;
            break;
        }
        let mut values = Vec::with_capacity(count);
        for (i, is_bool) in bools.iter().enumerate() {
            let value = row.get_ref(i)?;
            if storage[i].is_none() && value.data_type() != Type::Null {
                storage[i] = Some(value.data_type());
            }
            values.push(display_value(value, *is_bool));
        }
        rows.push(values);
        cancel.check()?;
    }

    let columns = names
        .into_iter()
        .zip(declared)
        .zip(categories)
        .zip(sources)
        .zip(storage)
        .map(|((((name, declared), category), source), storage)| ResultColumn {
            name,
            type_name: declared
                .filter(|declared| !declared.is_empty())
                .unwrap_or_else(|| storage_name(storage).to_string()),
            category: category.unwrap_or_else(|| value_category(storage)),
            source,
        })
        .collect();
    Ok((columns, rows, has_more))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{cancel_for, open, temp_db};
    use super::*;

    const SCHEMA: &str = "
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL,
            score REAL,
            active BOOLEAN DEFAULT 1,
            avatar BLOB,
            joined DATETIME,
            misc
        );
        INSERT INTO users VALUES (1, 'Ann', 9.5, 1, x'00ff', '2024-01-02 03:04:05', 7);
        INSERT INTO users VALUES (2, 'Bob', NULL, 0, NULL, NULL, 'text');";

    fn run_sql(conn: &Connection, sql: &str, limit: usize) -> AppResult<QueryResult> {
        let single = {
            let statements = sql::split_statements(sql, Engine::Sqlite);
            statements.len() == 1 && sql::is_select(&statements[0], Engine::Sqlite)
        };
        run(conn, &cancel_for(conn), sql, single, limit)
    }

    #[test]
    fn selects_rows_with_types_categories_and_sources() {
        let path = temp_db("select", SCHEMA);
        let conn = open(&path, false);
        let result = run_sql(
            &conn,
            "SELECT u.*, 1 + 1 AS two, 'x' AS label FROM users u ORDER BY id",
            100,
        )
        .unwrap();
        assert_eq!(result.kind, "rows");
        assert_eq!(result.rows_affected, None);
        assert!(result.messages.is_empty() && !result.has_more);

        let summary: Vec<(&str, &str, &str)> = result
            .columns
            .iter()
            .map(|c| (c.name.as_str(), c.type_name.as_str(), c.category))
            .collect();
        assert_eq!(
            summary,
            [
                ("id", "INTEGER", "number"),
                ("name", "TEXT", "text"),
                ("score", "REAL", "number"),
                ("active", "BOOLEAN", "bool"),
                ("avatar", "BLOB", "binary"),
                ("joined", "DATETIME", "datetime"),
                // No declared type: the first value decides
                ("misc", "INTEGER", "number"),
                ("two", "INTEGER", "number"),
                ("label", "TEXT", "text"),
            ]
        );
        let source = result.columns[1].source.as_ref().unwrap();
        assert_eq!(
            (source.schema.as_str(), source.table.as_str(), source.column.as_str()),
            ("main", "users", "name")
        );
        assert!(result.columns[7].source.is_none());

        let text = |v: &str| Some(v.to_string());
        assert_eq!(
            result.rows[0],
            [
                text("1"),
                text("Ann"),
                text("9.5"),
                text("true"),
                text("0x00FF"),
                text("2024-01-02 03:04:05"),
                text("7"),
                text("2"),
                text("x")
            ]
        );
        assert_eq!(result.rows[1][2], None);
        assert_eq!(result.rows[1][3], text("false"));
        assert_eq!(result.rows[1][6], text("text"));
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn caps_selects_and_stops_stepping() {
        let path = temp_db("cap", "CREATE TABLE t (n INTEGER);");
        let conn = open(&path, false);
        // An endless generator: only stopping after the cap lets this return at all
        let endless = "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT n FROM r";
        let result = run_sql(&conn, endless, crate::db::MAX_ROWS).unwrap();
        assert_eq!(result.rows.len(), crate::db::MAX_ROWS);
        assert!(result.has_more);
        assert_eq!(result.rows.last().unwrap()[0].as_deref(), Some("10000"));

        let exact = run_sql(&conn, "VALUES (1), (2), (3)", 3).unwrap();
        assert_eq!(exact.rows.len(), 3);
        assert!(!exact.has_more);
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn runs_scripts_statement_by_statement() {
        let path = temp_db("script", SCHEMA);
        let conn = open(&path, false);
        let script = "CREATE TABLE log (msg TEXT);
            CREATE TRIGGER audit AFTER UPDATE ON users BEGIN
                INSERT INTO log VALUES ('changed; ' || new.name);
            END;
            UPDATE users SET score = 1;
            INSERT INTO users (name) VALUES ('Cy'), ('Di');
            DELETE FROM users WHERE id = 99;";
        let result = run_sql(&conn, script, 100).unwrap();
        assert_eq!(result.kind, "command");
        assert_eq!(result.rows_affected, Some(4));
        assert_eq!(
            result.messages,
            [
                "Statement 1: executed",
                "Statement 2: executed",
                "Statement 3: 2 row(s)",
                "Statement 4: 2 row(s)",
                "Statement 5: 0 row(s)",
            ]
        );
        let logged: i64 = conn.query_row("SELECT count(*) FROM log", [], |r| r.get(0)).unwrap();
        assert_eq!(logged, 2);

        // Statements that return rows show the last result
        let result = run_sql(
            &conn,
            "UPDATE users SET score = 2 WHERE id = 1; PRAGMA table_info(users)",
            100,
        )
        .unwrap();
        assert_eq!(result.kind, "rows");
        assert_eq!(result.rows.len(), 7);
        assert_eq!(result.messages, ["Statement 1: 1 row(s)", "Statement 2: 7 row(s)"]);
        let returning = run_sql(&conn, "DELETE FROM users WHERE name = 'Di' RETURNING id", 100).unwrap();
        assert_eq!(returning.rows, [[Some("4".to_string())]]);

        // A failing statement stops the script with SQLite's message; earlier ones stay done
        let error = run_sql(
            &conn,
            "INSERT INTO log VALUES ('kept'); SELECT * FROM nope; INSERT INTO log VALUES ('no')",
            100,
        )
        .unwrap_err()
        .to_string();
        assert!(error.starts_with("no such table: nope"), "{error}");
        let kept: i64 = conn
            .query_row("SELECT count(*) FROM log WHERE msg IN ('kept', 'no')", [], |r| r.get(0))
            .unwrap();
        assert_eq!(kept, 1);
        assert_eq!(
            run_sql(&conn, " -- nothing\n", 100).unwrap_err().to_string(),
            "Nothing to run"
        );
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn read_only_connections_fail_writes_with_sqlite_message() {
        let path = temp_db("query-ro", SCHEMA);
        let conn = open(&path, true);
        assert_eq!(
            run_sql(&conn, "SELECT count(*) FROM users", 10).unwrap().rows[0][0].as_deref(),
            Some("2")
        );
        let error = run_sql(&conn, "UPDATE users SET name = 'x'", 10)
            .unwrap_err()
            .to_string();
        assert!(error.contains("readonly"), "{error}");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
