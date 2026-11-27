use rusqlite::{OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use crate::appdb::AppDb;
use crate::error::{AppError, AppResult};

/// A query saved by name for a connection (`tablok.db`). Times are in milliseconds since the epoch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub id: String,
    pub connection_id: String,
    pub database: String,
    pub name: String,
    pub sql: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// A saved query to create (`id: None`) or update
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedQueryInput {
    pub id: Option<String>,
    pub connection_id: String,
    pub database: String,
    pub name: String,
    pub sql: String,
}

const COLUMNS: &str = "id, connection_id, database, name, sql, created_at, updated_at";

fn saved_query(row: &Row) -> rusqlite::Result<SavedQuery> {
    Ok(SavedQuery {
        id: row.get(0)?,
        connection_id: row.get(1)?,
        database: row.get(2)?,
        name: row.get(3)?,
        sql: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
    })
}

fn clean_name(name: &str) -> AppResult<String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(AppError::msg("The saved query needs a name"));
    }
    Ok(name.to_string())
}

fn gone() -> AppError {
    AppError::msg("The saved query no longer exists")
}

impl AppDb {
    /// Saved queries (of one connection, or all of them), by name
    pub fn list_saved_queries(&self, connection_id: Option<&str>) -> AppResult<Vec<SavedQuery>> {
        let conn = self.conn.lock().unwrap();
        let mut statement = conn.prepare(&format!(
            "SELECT {COLUMNS} FROM saved_queries WHERE ?1 IS NULL OR connection_id = ?1
             ORDER BY name COLLATE NOCASE, created_at"
        ))?;
        let queries = statement
            .query_map([connection_id], saved_query)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(queries)
    }

    /// Creates a saved query (with a new id) or updates one (its connection, database, name and SQL)
    pub fn save_query(&self, input: SavedQueryInput, now: i64) -> AppResult<SavedQuery> {
        let name = clean_name(&input.name)?;
        let conn = self.conn.lock().unwrap();
        let id = match input.id.filter(|id| !id.is_empty()) {
            Some(id) => {
                let changed = conn.execute(
                    "UPDATE saved_queries SET connection_id = ?2, database = ?3, name = ?4, sql = ?5, updated_at = ?6
                     WHERE id = ?1",
                    params![id, input.connection_id, input.database, name, input.sql, now],
                )?;
                if changed == 0 {
                    return Err(gone());
                }
                id
            }
            None => {
                let id = uuid::Uuid::new_v4().to_string();
                conn.execute(
                    &format!("INSERT INTO saved_queries ({COLUMNS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)"),
                    params![id, input.connection_id, input.database, name, input.sql, now],
                )?;
                id
            }
        };
        get(&conn, &id)
    }

    pub fn rename_saved_query(&self, id: &str, name: &str, now: i64) -> AppResult<SavedQuery> {
        let name = clean_name(name)?;
        let conn = self.conn.lock().unwrap();
        let changed = conn.execute(
            "UPDATE saved_queries SET name = ?2, updated_at = ?3 WHERE id = ?1",
            params![id, name, now],
        )?;
        if changed == 0 {
            return Err(gone());
        }
        get(&conn, id)
    }

    pub fn delete_saved_query(&self, id: &str) -> AppResult<()> {
        self.conn
            .lock()
            .unwrap()
            .execute("DELETE FROM saved_queries WHERE id = ?1", [id])?;
        Ok(())
    }

    /// The connection was deleted: so are its saved queries. Returns how many there were.
    pub fn delete_connection_queries(&self, connection_id: &str) -> AppResult<usize> {
        let deleted = self
            .conn
            .lock()
            .unwrap()
            .execute("DELETE FROM saved_queries WHERE connection_id = ?1", [connection_id])?;
        Ok(deleted)
    }
}

fn get(conn: &rusqlite::Connection, id: &str) -> AppResult<SavedQuery> {
    conn.query_row(
        &format!("SELECT {COLUMNS} FROM saved_queries WHERE id = ?1"),
        [id],
        saved_query,
    )
    .optional()?
    .ok_or_else(gone)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appdb::tests::temp_appdb;

    fn input(connection_id: &str, name: &str, sql: &str) -> SavedQueryInput {
        SavedQueryInput {
            id: None,
            connection_id: connection_id.into(),
            database: "app".into(),
            name: name.into(),
            sql: sql.into(),
        }
    }

    fn names(db: &AppDb, connection_id: Option<&str>) -> Vec<String> {
        db.list_saved_queries(connection_id)
            .unwrap()
            .into_iter()
            .map(|q| q.name)
            .collect()
    }

    #[test]
    fn creates_lists_by_name_and_reloads() {
        let (dir, db) = temp_appdb("saved-create");
        let created = db
            .save_query(input("pg", "  Active users ", "SELECT 1"), 1_000)
            .unwrap();
        assert_eq!(created.name, "Active users");
        assert_eq!((created.created_at, created.updated_at), (1_000, 1_000));
        assert!(!created.id.is_empty());
        db.save_query(input("pg", "by role", "SELECT 2"), 2_000).unwrap();
        db.save_query(input("ms", "Grades", "SELECT 3"), 3_000).unwrap();

        assert_eq!(names(&db, Some("pg")), ["Active users", "by role"]);
        assert_eq!(names(&db, None), ["Active users", "by role", "Grades"]);
        drop(db);
        let db = AppDb::load(dir.join("tablok.db"));
        assert_eq!(db.list_saved_queries(Some("pg")).unwrap()[0], created);
    }

    #[test]
    fn updates_and_renames_keeping_the_creation_time() {
        let (_, db) = temp_appdb("saved-update");
        let created = db.save_query(input("pg", "Users", "SELECT 1"), 1_000).unwrap();
        let updated = db
            .save_query(
                SavedQueryInput {
                    id: Some(created.id.clone()),
                    database: "school".into(),
                    ..input("pg", "Users", "SELECT 2")
                },
                2_000,
            )
            .unwrap();
        assert_eq!(updated.id, created.id);
        assert_eq!(
            (updated.sql.as_str(), updated.database.as_str()),
            ("SELECT 2", "school")
        );
        assert_eq!((updated.created_at, updated.updated_at), (1_000, 2_000));

        let renamed = db.rename_saved_query(&created.id, "All users", 3_000).unwrap();
        assert_eq!((renamed.name.as_str(), renamed.sql.as_str()), ("All users", "SELECT 2"));
        assert_eq!(db.list_saved_queries(None).unwrap(), [renamed]);
    }

    #[test]
    fn rejects_empty_names_and_missing_queries() {
        let (_, db) = temp_appdb("saved-errors");
        assert!(db.save_query(input("pg", "  ", "SELECT 1"), 1).is_err());
        let missing = SavedQueryInput {
            id: Some("nope".into()),
            ..input("pg", "Users", "SELECT 1")
        };
        assert_eq!(db.save_query(missing, 1).unwrap_err().to_string(), gone().to_string());
        assert!(db.rename_saved_query("nope", "x", 1).is_err());
        let created = db.save_query(input("pg", "Users", "SELECT 1"), 1).unwrap();
        assert!(db.rename_saved_query(&created.id, "", 2).is_err());
        assert_eq!(names(&db, None), ["Users"]);
    }

    #[test]
    fn deletes_one_query_or_those_of_a_connection() {
        let (_, db) = temp_appdb("saved-delete");
        let first = db.save_query(input("pg", "A", "SELECT 1"), 1).unwrap();
        db.save_query(input("pg", "B", "SELECT 2"), 2).unwrap();
        db.save_query(input("pg", "C", "SELECT 3"), 3).unwrap();
        db.save_query(input("ms", "D", "SELECT 4"), 4).unwrap();
        db.delete_saved_query(&first.id).unwrap();
        assert_eq!(names(&db, None), ["B", "C", "D"]);

        assert_eq!(db.delete_connection_queries("pg").unwrap(), 2);
        assert_eq!(names(&db, None), ["D"]);
        assert_eq!(db.delete_connection_queries("pg").unwrap(), 0);
    }
}
