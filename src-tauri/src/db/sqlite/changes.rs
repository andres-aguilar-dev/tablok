use rusqlite::types::Value;
use rusqlite::{Connection, Transaction, TransactionBehavior, params_from_iter};

use super::metadata::table_details;
use super::values::bind_value;
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

/// Applies the edits in one transaction: each UPDATE must touch exactly one row, or nothing is
/// saved. Values are bound as parameters and the column affinity converts them (no CAST: in
/// SQLite it would silently turn `'abc'` into 0 in a numeric column).
pub(super) fn apply_changes(conn: &Connection, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
    let details = table_details(conn, schema, table)?;
    let target = format!(
        "{}.{}",
        quote_ident(schema, Engine::Sqlite),
        quote_ident(&details.name, Engine::Sqlite)
    );
    // IMMEDIATE takes the write lock up front (waiting up to the busy timeout) instead of failing midway
    let transaction = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
    let mut total = 0;

    for (index, change) in changes.iter().enumerate() {
        let mut params: Vec<Value> = Vec::new();
        let mut assign = |cell: &CellValue, is_key: bool| -> AppResult<String> {
            let column = details
                .column(&cell.column)
                .ok_or_else(|| AppError::msg(format!("Column {} does not exist in {table}", cell.column)))?;
            let name = quote_ident(&column.name, Engine::Sqlite);
            match &cell.value {
                None if is_key => return Ok(format!("{name} IS NULL")),
                None => params.push(Value::Null),
                Some(value) => params.push(bind_value(value, &column.data_type)),
            }
            Ok(format!("{name} = ?{}", params.len()))
        };
        let sets = change
            .values
            .iter()
            .map(|cell| assign(cell, false))
            .collect::<AppResult<Vec<_>>>()?;
        let filters = change
            .key
            .iter()
            .map(|cell| assign(cell, true))
            .collect::<AppResult<Vec<_>>>()?;
        if sets.is_empty() || filters.is_empty() {
            continue;
        }

        let sql = format!(
            "UPDATE {target} SET {} WHERE {}",
            sets.join(", "),
            filters.join(" AND ")
        );
        let count = transaction.execute(&sql, params_from_iter(params))?;
        if count != 1 {
            // Dropping the transaction rolls it back
            return Err(AppError::msg(format!(
                "Row {} would affect {count} rows (expected 1). No changes were saved.",
                index + 1
            )));
        }
        total += count as u64;
    }

    transaction.commit()?;
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::super::tests::{open, temp_db};
    use super::*;

    const SCHEMA: &str = "
        CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, age INTEGER, active BOOLEAN, note);
        INSERT INTO people VALUES (1, 'Ann', 30, 1, NULL), (2, 'Bob', 40, 0, 'x');
        CREATE TABLE loose (k, v TEXT, PRIMARY KEY (k));
        INSERT INTO loose VALUES (7, 'seven'), ('7', 'text seven');";

    fn change(key: &[(&str, Option<&str>)], values: &[(&str, Option<&str>)]) -> RowChange {
        let cells = |pairs: &[(&str, Option<&str>)]| {
            pairs
                .iter()
                .map(|(column, value)| CellValue {
                    column: column.to_string(),
                    value: value.map(str::to_string),
                })
                .collect()
        };
        RowChange {
            key: cells(key),
            values: cells(values),
        }
    }

    fn row(conn: &Connection, id: i64) -> (String, i64, i64, Option<String>) {
        conn.query_row("SELECT name, age, active, note FROM people WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap()
    }

    #[test]
    fn saves_edits_in_one_transaction() {
        let path = temp_db("changes", SCHEMA);
        let conn = open(&path, false);
        let changes = [
            change(&[("id", Some("1"))], &[("name", Some("Annie")), ("age", Some("31"))]),
            change(&[("id", Some("2"))], &[("active", Some("true")), ("note", None)]),
        ];
        assert_eq!(apply_changes(&conn, "main", "people", &changes).unwrap(), 2);
        assert_eq!(row(&conn, 1), ("Annie".into(), 31, 1, None));
        // `true` is stored as 1 in a boolean column, and NULL as NULL
        assert_eq!(row(&conn, 2), ("Bob".into(), 40, 1, None));
        let age_type: String = conn
            .query_row("SELECT typeof(age) FROM people WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(age_type, "integer");

        // A key without a declared type matches the number, not the text that looks the same
        let loose = [change(&[("k", Some("7"))], &[("v", Some("SEVEN"))])];
        assert_eq!(apply_changes(&conn, "main", "loose", &loose).unwrap(), 1);
        let v: String = conn
            .query_row("SELECT v FROM loose WHERE k = 7", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v, "SEVEN");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn rolls_back_everything_unless_each_row_matches_once() {
        let path = temp_db("rollback", SCHEMA);
        let conn = open(&path, false);
        let changes = [
            change(&[("id", Some("1"))], &[("name", Some("Changed"))]),
            change(&[("id", Some("99"))], &[("name", Some("Ghost"))]),
        ];
        let error = apply_changes(&conn, "main", "people", &changes)
            .unwrap_err()
            .to_string();
        assert_eq!(error, "Row 2 would affect 0 rows (expected 1). No changes were saved.");
        assert_eq!(row(&conn, 1).0, "Ann");
        assert!(conn.is_autocommit(), "the transaction must not stay open");

        // Filtering on a non-unique column would touch two rows
        let wide = [change(
            &[("active", Some("true")), ("age", None)],
            &[("name", Some("x"))],
        )];
        conn.execute_batch("UPDATE people SET active = 1, age = NULL").unwrap();
        let error = apply_changes(&conn, "main", "people", &wide).unwrap_err().to_string();
        assert!(error.contains("would affect 2 rows"), "{error}");

        let unknown = [change(&[("id", Some("1"))], &[("nope", Some("x"))])];
        assert!(apply_changes(&conn, "main", "people", &unknown).is_err());
        assert!(conn.is_autocommit());
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn read_only_connections_save_nothing() {
        let path = temp_db("changes-ro", SCHEMA);
        let conn = open(&path, true);
        let changes = [change(&[("id", Some("1"))], &[("name", Some("Nope"))])];
        let error = apply_changes(&conn, "main", "people", &changes)
            .unwrap_err()
            .to_string();
        assert!(error.contains("readonly"), "{error}");
        assert_eq!(row(&conn, 1).0, "Ann");
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
