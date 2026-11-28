use rusqlite::{OptionalExtension, params};

use crate::appdb::AppDb;
use crate::error::AppResult;

/// Diagram layouts (`tablok.db`): one per connection, database and schema. The layout is JSON text
/// owned by the frontend; it is stored as is.
impl AppDb {
    /// The saved layout of a schema's diagram, if any
    pub fn get_diagram(&self, connection_id: &str, database: &str, schema: &str) -> AppResult<Option<String>> {
        let layout = self
            .conn
            .lock()
            .unwrap()
            .query_row(
                "SELECT layout FROM diagrams WHERE connection_id = ?1 AND database = ?2 AND schema = ?3",
                params![connection_id, database, schema],
                |row| row.get(0),
            )
            .optional()?;
        Ok(layout)
    }

    /// Saves the layout of a schema's diagram, replacing the previous one (`now`: milliseconds
    /// since the epoch)
    pub fn save_diagram(
        &self,
        connection_id: &str,
        database: &str,
        schema: &str,
        layout: &str,
        now: i64,
    ) -> AppResult<()> {
        self.conn.lock().unwrap().execute(
            "INSERT INTO diagrams (connection_id, database, schema, layout, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (connection_id, database, schema) DO UPDATE SET layout = excluded.layout, updated_at = excluded.updated_at",
            params![connection_id, database, schema, layout, now],
        )?;
        Ok(())
    }

    pub fn delete_diagram(&self, connection_id: &str, database: &str, schema: &str) -> AppResult<()> {
        self.conn.lock().unwrap().execute(
            "DELETE FROM diagrams WHERE connection_id = ?1 AND database = ?2 AND schema = ?3",
            params![connection_id, database, schema],
        )?;
        Ok(())
    }

    /// The connection was deleted: so are its diagrams. Returns how many there were.
    pub fn delete_connection_diagrams(&self, connection_id: &str) -> AppResult<usize> {
        let deleted = self
            .conn
            .lock()
            .unwrap()
            .execute("DELETE FROM diagrams WHERE connection_id = ?1", [connection_id])?;
        Ok(deleted)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::appdb::tests::temp_appdb;

    fn count(db: &AppDb) -> i64 {
        db.conn
            .lock()
            .unwrap()
            .query_row("SELECT COUNT(*) FROM diagrams", [], |row| row.get(0))
            .unwrap()
    }

    #[test]
    fn saving_again_replaces_the_layout_and_survives_a_reload() {
        let (dir, db) = temp_appdb("diagram-upsert");
        assert_eq!(db.get_diagram("pg", "app", "public").unwrap(), None);
        db.save_diagram("pg", "app", "public", r#"{"v":1}"#, 1_000).unwrap();
        db.save_diagram("pg", "app", "public", r#"{"v":2}"#, 2_000).unwrap();
        assert_eq!(count(&db), 1);
        let updated_at: i64 = db
            .conn
            .lock()
            .unwrap()
            .query_row("SELECT updated_at FROM diagrams", [], |row| row.get(0))
            .unwrap();
        assert_eq!(updated_at, 2_000);
        drop(db);
        let db = AppDb::load(dir.join("tablok.db"));
        assert_eq!(
            db.get_diagram("pg", "app", "public").unwrap().as_deref(),
            Some(r#"{"v":2}"#)
        );
    }

    #[test]
    fn each_schema_has_its_own_diagram() {
        let (_, db) = temp_appdb("diagram-schemas");
        db.save_diagram("pg", "app", "public", "a", 1).unwrap();
        db.save_diagram("pg", "app", "audit", "b", 2).unwrap();
        db.save_diagram("pg", "school", "public", "c", 3).unwrap();
        db.save_diagram("ms", "app", "public", "d", 4).unwrap();
        assert_eq!(count(&db), 4);
        assert_eq!(db.get_diagram("pg", "app", "public").unwrap().as_deref(), Some("a"));
        assert_eq!(db.get_diagram("pg", "app", "audit").unwrap().as_deref(), Some("b"));
        assert_eq!(db.get_diagram("pg", "school", "public").unwrap().as_deref(), Some("c"));
        assert_eq!(db.get_diagram("ms", "app", "public").unwrap().as_deref(), Some("d"));
    }

    #[test]
    fn deletes_one_diagram_or_those_of_a_connection() {
        let (_, db) = temp_appdb("diagram-delete");
        db.save_diagram("pg", "app", "public", "a", 1).unwrap();
        db.save_diagram("pg", "app", "audit", "b", 2).unwrap();
        db.save_diagram("pg", "school", "public", "c", 3).unwrap();
        db.save_diagram("ms", "app", "public", "d", 4).unwrap();
        db.delete_diagram("pg", "app", "public").unwrap();
        assert_eq!(db.get_diagram("pg", "app", "public").unwrap(), None);
        assert_eq!(count(&db), 3);

        assert_eq!(db.delete_connection_diagrams("pg").unwrap(), 2);
        assert_eq!(count(&db), 1);
        assert_eq!(db.get_diagram("ms", "app", "public").unwrap().as_deref(), Some("d"));
        assert_eq!(db.delete_connection_diagrams("pg").unwrap(), 0);
    }
}
