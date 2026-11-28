use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension};

use crate::db::graph::{self, ColumnRow, KeyRow};
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

/// The version, after reading the schema (see `connection::open`)
pub(super) fn server_version(conn: &Connection) -> AppResult<String> {
    let version: String = conn.query_row("SELECT sqlite_version()", [], |row| row.get(0))?;
    Ok(format!("SQLite {version}"))
}

fn schema_table(schema: &str) -> String {
    format!("{}.sqlite_schema", quote_ident(schema, Engine::Sqlite))
}

/// Tables and views, without SQLite's internal tables (`sqlite_sequence`, `sqlite_stat1`…)
pub(super) fn list_objects(conn: &Connection, schema: &str) -> AppResult<Vec<DbObject>> {
    let sql = format!(
        r"SELECT name, type FROM {} WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\_%' ESCAPE '\'
          ORDER BY name COLLATE NOCASE",
        schema_table(schema)
    );
    let mut statement = conn.prepare(&sql)?;
    let objects = statement
        .query_map([], |row| {
            let kind: String = row.get(1)?;
            Ok(DbObject {
                name: row.get(0)?,
                kind: if kind == "view" { "view" } else { "table" },
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(objects)
}

/// Bytes of each object (table or index) of the schema, from the `dbstat` virtual table
fn object_sizes(conn: &Connection, schema: &str) -> AppResult<Vec<(String, String, String, i64)>> {
    // Each table's own pages and its indexes', with the table they belong to
    let sql = format!(
        "SELECT m.name, m.type, m.tbl_name, COALESCE(SUM(s.pgsize), 0)
         FROM {} m LEFT JOIN dbstat(?1) s ON s.name = m.name
         WHERE m.type IN ('table', 'index') GROUP BY m.name, m.type, m.tbl_name",
        schema_table(schema)
    );
    let mut statement = conn.prepare(&sql)?;
    let rows = statement
        .query_map([schema], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

/// Size of each table, its indexes included
pub(super) fn table_sizes(conn: &Connection, schema: &str) -> AppResult<std::collections::HashMap<String, i64>> {
    let mut sizes = std::collections::HashMap::new();
    for (_, _, table, bytes) in object_sizes(conn, schema)? {
        *sizes.entry(table).or_insert(0) += bytes;
    }
    Ok(sizes)
}

/// A table's pages and each of its indexes' (SQLite keeps long values in overflow pages of the table)
pub(super) fn table_storage(conn: &Connection, schema: &str, table: &str) -> AppResult<TableStorage> {
    let objects: Vec<_> = object_sizes(conn, schema)?
        .into_iter()
        .filter(|(_, _, owner, _)| owner.eq_ignore_ascii_case(table))
        .collect();
    let data = objects
        .iter()
        .filter(|(_, kind, ..)| kind == "table")
        .map(|o| o.3)
        .sum::<i64>();
    let mut index_sizes: Vec<IndexSize> = objects
        .iter()
        .filter(|(_, kind, ..)| kind == "index")
        .map(|(name, _, _, bytes)| IndexSize {
            name: name.clone(),
            bytes: *bytes,
        })
        .collect();
    index_sizes.sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name)));
    let indexes = index_sizes.iter().map(|index| index.bytes).sum::<i64>();
    let rows: Option<i64> = conn
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM {}.{}",
                quote_ident(schema, Engine::Sqlite),
                quote_ident(table, Engine::Sqlite)
            ),
            [],
            |row| row.get(0),
        )
        .ok();
    Ok(TableStorage {
        total: Some(data + indexes),
        data: Some(data),
        indexes: Some(indexes),
        external: None,
        rows,
        index_sizes,
    })
}

/// Tables and the foreign keys between them, in two queries. Names are case-insensitive in
/// SQLite: a key gets the names the tables and columns were created with.
pub(super) fn schema_graph(conn: &Connection, schema: &str) -> AppResult<SchemaGraph> {
    let tables = schema_table(schema);
    let mut statement = conn.prepare(&format!(
        r"SELECT m.name, x.name, x.type, x.pk > 0 FROM {tables} m JOIN pragma_table_xinfo(m.name, ?1) x
          WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite\_%' ESCAPE '\' AND x.hidden <> 1
          ORDER BY m.name, x.cid"
    ))?;
    let columns = statement
        .query_map([schema], |row| {
            Ok(ColumnRow {
                table: row.get(0)?,
                name: row.get(1)?,
                data_type: row.get(2)?,
                is_primary_key: row.get(3)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    // `to` is NULL when the key references the parent's primary key: the column at the same position
    let mut statement = conn.prepare(&format!(
        r#"SELECT m.name, f.id, c.name, p.name, r.name
           FROM {tables} m
           JOIN pragma_foreign_key_list(m.name, ?1) f
           JOIN pragma_table_info(m.name, ?1) c ON c.name = f."from" COLLATE NOCASE
           JOIN {tables} p ON p.type = 'table' AND p.name = f."table" COLLATE NOCASE
           JOIN pragma_table_info(p.name, ?1) r
             ON CASE WHEN f."to" IS NULL THEN r.pk = f.seq + 1 ELSE r.name = f."to" COLLATE NOCASE END
           WHERE m.type = 'table'
           ORDER BY m.name, f.id, f.seq"#
    ))?;
    let keys = statement
        .query_map([schema], |row| {
            Ok(KeyRow {
                table: row.get(0)?,
                key: row.get::<_, i64>(1)?.to_string(),
                column: row.get(2)?,
                ref_table: row.get(3)?,
                ref_column: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(graph::build(columns, keys))
}

pub(super) fn table_details(conn: &Connection, schema: &str, table: &str) -> AppResult<TableDetails> {
    // Names are case-insensitive in SQLite: use the one stored in the schema
    let (name, kind): (String, String) = conn
        .query_row(
            &format!(
                "SELECT name, type FROM {} WHERE name = ?1 COLLATE NOCASE AND type IN ('table', 'view')",
                schema_table(schema)
            ),
            [table],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?
        .ok_or_else(|| AppError::msg(format!("Table {schema}.{table} does not exist")))?;
    let table = name.as_str();
    let without_rowid: bool = conn
        .query_row(
            "SELECT wr FROM pragma_table_list WHERE schema = ?1 AND name = ?2",
            [schema, table],
            |row| row.get(0),
        )
        .optional()?
        .unwrap_or(false);

    // (name, type, notnull, default, pk position, hidden): hidden 1 is a virtual table's hidden
    // column, 2 and 3 are generated columns (VIRTUAL / STORED)
    let mut statement = conn.prepare(
        r#"SELECT name, type, "notnull", dflt_value, pk, hidden FROM pragma_table_xinfo(?1, ?2) ORDER BY cid"#,
    )?;
    let raw = statement
        .query_map([table, schema], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, bool>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, i64>(5)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let key_count = raw.iter().filter(|column| column.4 > 0).count();
    let columns: Vec<ColumnDetail> = raw
        .into_iter()
        .filter(|column| column.5 != 1)
        .map(|(name, data_type, not_null, default, pk, hidden)| {
            // INTEGER PRIMARY KEY is an alias of the rowid: assigned automatically and never NULL
            let is_rowid = pk > 0 && key_count == 1 && !without_rowid && data_type.eq_ignore_ascii_case("INTEGER");
            ColumnDetail {
                name,
                data_type,
                nullable: !not_null && !is_rowid,
                default,
                is_primary_key: pk > 0,
                is_identity: is_rowid,
                is_generated: hidden >= 2,
                comment: None,
            }
        })
        .collect();

    let indexes = if kind == "view" {
        Vec::new()
    } else {
        indexes(conn, schema, table)?
    };
    let foreign_keys = if kind == "view" {
        Vec::new()
    } else {
        foreign_keys(conn, schema, table)?
    };

    Ok(TableDetails {
        schema: schema.to_string(),
        name: table.to_string(),
        kind: if kind == "view" { "view" } else { "table" },
        columns,
        indexes,
        foreign_keys,
        row_estimate: row_estimate(conn, schema, table),
        // Measuring a table's pages (dbstat) means reading all of them: not worth it here
        size_bytes: None,
        comment: None,
    })
}

fn indexes(conn: &Connection, schema: &str, table: &str) -> AppResult<Vec<IndexDetail>> {
    let mut list = conn.prepare(&format!(
        r#"SELECT il.name, il."unique", il.origin, il.partial, s.sql
           FROM pragma_index_list(?1, ?2) il
           LEFT JOIN {} s ON s.type = 'index' AND s.name = il.name
           ORDER BY il.origin = 'pk' DESC, il.name"#,
        schema_table(schema)
    ))?;
    let found = list
        .query_map([table, schema], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, bool>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, bool>(3)?,
                row.get::<_, Option<String>>(4)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut info = conn.prepare("SELECT name FROM pragma_index_info(?1, ?2) ORDER BY seqno")?;
    let mut indexes = Vec::new();
    for (name, is_unique, origin, partial, definition) in found {
        let columns = info
            .query_map([name.as_str(), schema], |row| row.get::<_, Option<String>>(0))?
            .map(|column| column.map(|column| column.unwrap_or_else(|| "(expression)".into())))
            .collect::<Result<Vec<_>, _>>()?
            .join(", ");
        indexes.push(IndexDetail {
            name,
            columns,
            is_unique,
            is_primary: origin == "pk",
            // Every SQLite index is a B-tree
            method: if partial { "btree, partial" } else { "btree" }.into(),
            // Indexes created by UNIQUE / PRIMARY KEY constraints have no SQL of their own
            definition,
        });
    }
    Ok(indexes)
}

fn foreign_keys(conn: &Connection, schema: &str, table: &str) -> AppResult<Vec<ForeignKeyDetail>> {
    let mut statement = conn.prepare(
        r#"SELECT id, "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?1, ?2) ORDER BY id, seq"#,
    )?;
    let rows = statement
        .query_map([table, schema], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, Option<String>>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, String>(5)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;

    // One row per column: group them by constraint
    let mut grouped: BTreeMap<i64, Reference> = BTreeMap::new();
    for (id, parent, from, to, on_update, on_delete) in rows {
        let entry = grouped.entry(id).or_insert_with(|| Reference {
            parent,
            from: Vec::new(),
            to: Vec::new(),
            on_update,
            on_delete,
        });
        entry.from.push(from);
        entry.to.push(to);
    }

    let mut keys = Vec::new();
    for Reference {
        parent,
        from,
        to,
        on_update,
        on_delete,
    } in grouped.into_values()
    {
        // `REFERENCES parent` without columns points at the parent's primary key
        let ref_columns = if to.iter().all(Option::is_some) {
            to.into_iter().flatten().collect()
        } else {
            primary_key(conn, schema, &parent)?
        };
        let columns = from.join(", ");
        keys.push(ForeignKeyDetail {
            // SQLite doesn't report constraint names
            name: format!("({columns}) → {parent}"),
            columns,
            ref_schema: schema.to_string(),
            ref_table: parent,
            ref_columns: ref_columns.join(", "),
            on_update,
            on_delete,
        });
    }
    Ok(keys)
}

/// A foreign key put together from its rows in `pragma_foreign_key_list` (one per column)
struct Reference {
    parent: String,
    from: Vec<String>,
    /// `None` when the key references the parent's primary key implicitly
    to: Vec<Option<String>>,
    on_update: String,
    on_delete: String,
}

fn primary_key(conn: &Connection, schema: &str, table: &str) -> AppResult<Vec<String>> {
    let mut statement = conn.prepare("SELECT name FROM pragma_table_info(?1, ?2) WHERE pk > 0 ORDER BY pk")?;
    let columns = statement
        .query_map([table, schema], |row| row.get(0))?
        .collect::<Result<Vec<String>, _>>()?;
    Ok(columns)
}

/// Row count from the statistics of the last ANALYZE, if any (counting the rows could take long)
fn row_estimate(conn: &Connection, schema: &str, table: &str) -> Option<i64> {
    let sql = format!(
        "SELECT stat FROM {}.sqlite_stat1 WHERE tbl = ?1 ORDER BY idx IS NOT NULL LIMIT 1",
        quote_ident(schema, Engine::Sqlite)
    );
    let stat: String = conn.query_row(&sql, [table], |row| row.get(0)).ok()?;
    stat.split_whitespace().next()?.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{open, temp_db};
    use super::*;

    const SCHEMA: &str = r#"
        CREATE TABLE authors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE);
        CREATE TABLE books (
            isbn TEXT NOT NULL,
            edition INTEGER NOT NULL DEFAULT 1,
            author_id INTEGER REFERENCES authors ON DELETE CASCADE,
            title VARCHAR(200),
            "Price $" NUMERIC(10, 2),
            slug TEXT GENERATED ALWAYS AS (lower(title)) VIRTUAL,
            PRIMARY KEY (isbn, edition)
        ) WITHOUT ROWID;
        CREATE INDEX books_title ON books (title) WHERE title IS NOT NULL;
        CREATE INDEX books_lower ON books (lower(title));
        CREATE TABLE reviews (
            id INTEGER PRIMARY KEY,
            isbn TEXT, edition INTEGER,
            FOREIGN KEY (isbn, edition) REFERENCES books (isbn, edition) ON UPDATE CASCADE
        );
        CREATE VIEW recent AS SELECT title FROM books;
        INSERT INTO authors (name) VALUES ('Ann'), ('Bob');"#;

    #[test]
    fn measures_tables_and_their_indexes() {
        let path = temp_db("sizes", SCHEMA);
        let conn = open(&path, false);
        let sizes = table_sizes(&conn, "main").unwrap();
        let page: i64 = conn.query_row("PRAGMA page_size", [], |row| row.get(0)).unwrap();
        // authors: its table and its UNIQUE index, one page each
        assert_eq!(sizes["authors"], 2 * page);
        assert!(sizes.contains_key("books") && !sizes.contains_key("recent"));

        let storage = table_storage(&conn, "main", "authors").unwrap();
        assert_eq!(storage.total, Some(2 * page));
        assert_eq!(storage.data, Some(page));
        assert_eq!(storage.indexes, Some(page));
        assert_eq!(storage.rows, Some(2));
        assert_eq!(storage.index_sizes.len(), 1);
        assert!(storage.index_sizes[0].name.starts_with("sqlite_autoindex_authors"));
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn lists_tables_and_views_without_internal_tables() {
        let path = temp_db("objects", SCHEMA);
        let conn = open(&path, false);
        // AUTOINCREMENT created sqlite_sequence; ANALYZE creates sqlite_stat1
        conn.execute_batch("ANALYZE").unwrap();
        let objects: Vec<(String, &str)> = list_objects(&conn, "main")
            .unwrap()
            .into_iter()
            .map(|o| (o.name, o.kind))
            .collect();
        assert_eq!(
            objects,
            [
                ("authors".to_string(), "table"),
                ("books".to_string(), "table"),
                ("recent".to_string(), "view"),
                ("reviews".to_string(), "table"),
            ]
        );
        assert!(server_version(&conn).unwrap().starts_with("SQLite 3."));
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn graphs_tables_and_the_keys_between_them() {
        let path = temp_db("graph", SCHEMA);
        let conn = open(&path, false);
        // Names in other cases, a self-reference and a key to a table that doesn't exist
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             CREATE TABLE staff (id INTEGER PRIMARY KEY, boss INTEGER REFERENCES STAFF (ID), Author INTEGER,
                                 ghost INTEGER REFERENCES missing (id), FOREIGN KEY (author) REFERENCES Authors);",
        )
        .unwrap();
        let graph = schema_graph(&conn, "main").unwrap();
        let tables: Vec<_> = graph.tables.iter().map(|t| t.name.as_str()).collect();
        assert_eq!(tables, ["authors", "books", "reviews", "staff"]);
        let books = &graph.tables[1];
        // The hidden-in-virtual-tables filter keeps generated columns
        assert_eq!(books.columns.len(), 6);
        assert!(books.columns[0].is_primary_key && books.columns[1].is_primary_key && !books.columns[2].is_primary_key);

        let keys: Vec<_> = graph
            .foreign_keys
            .iter()
            .map(|k| {
                (
                    k.table.as_str(),
                    k.columns.join(","),
                    k.ref_table.as_str(),
                    k.ref_columns.join(","),
                )
            })
            .collect();
        let expected = [
            ("books", "author_id".to_string(), "authors", "id".to_string()),
            (
                "reviews",
                "isbn,edition".to_string(),
                "books",
                "isbn,edition".to_string(),
            ),
            ("staff", "Author".to_string(), "authors", "id".to_string()),
            ("staff", "boss".to_string(), "staff", "id".to_string()),
        ];
        assert_eq!(keys.len(), expected.len());
        for key in expected {
            assert!(keys.contains(&key), "{key:?} in {keys:?}");
        }
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn describes_columns_indexes_and_foreign_keys() {
        let path = temp_db("details", SCHEMA);
        let conn = open(&path, false);

        let authors = table_details(&conn, "main", "AUTHORS").unwrap();
        assert_eq!(authors.name, "authors");
        let id = authors.column("id").unwrap();
        assert!(id.is_primary_key && id.is_identity && !id.nullable);
        assert_eq!(authors.indexes.len(), 1);
        assert_eq!(authors.indexes[0].columns, "name");
        assert!(authors.indexes[0].is_unique && authors.indexes[0].definition.is_none());

        let books = table_details(&conn, "main", "books").unwrap();
        assert_eq!(books.kind, "table");
        type Summary<'a> = (&'a str, &'a str, bool, Option<&'a str>, bool, bool);
        let summary: Vec<Summary> = books
            .columns
            .iter()
            .map(|c| {
                (
                    c.name.as_str(),
                    c.data_type.as_str(),
                    c.nullable,
                    c.default.as_deref(),
                    c.is_primary_key,
                    c.is_generated,
                )
            })
            .collect();
        assert_eq!(
            summary,
            [
                ("isbn", "TEXT", false, None, true, false),
                ("edition", "INTEGER", false, Some("1"), true, false),
                ("author_id", "INTEGER", true, None, false, false),
                ("title", "VARCHAR(200)", true, None, false, false),
                ("Price $", "NUMERIC(10, 2)", true, None, false, false),
                ("slug", "TEXT", true, None, false, true),
            ]
        );
        // A composite or WITHOUT ROWID key is not a rowid alias
        assert!(books.columns.iter().all(|c| !c.is_identity));

        let indexes: Vec<(&str, &str, bool, &str)> = books
            .indexes
            .iter()
            .map(|i| (i.name.as_str(), i.columns.as_str(), i.is_primary, i.method.as_str()))
            .collect();
        assert_eq!(
            indexes,
            [
                ("sqlite_autoindex_books_1", "isbn, edition", true, "btree"),
                ("books_lower", "(expression)", false, "btree"),
                ("books_title", "title", false, "btree, partial"),
            ]
        );
        assert!(
            books.indexes[2]
                .definition
                .as_deref()
                .unwrap()
                .starts_with("CREATE INDEX books_title")
        );

        // `REFERENCES authors` without columns points at its primary key
        let fk = &books.foreign_keys[0];
        assert_eq!(
            (fk.columns.as_str(), fk.ref_table.as_str(), fk.ref_columns.as_str()),
            ("author_id", "authors", "id")
        );
        assert_eq!((fk.on_update.as_str(), fk.on_delete.as_str()), ("NO ACTION", "CASCADE"));
        let reviews = table_details(&conn, "main", "reviews").unwrap();
        let fk = &reviews.foreign_keys[0];
        assert_eq!(
            (fk.columns.as_str(), fk.ref_columns.as_str()),
            ("isbn, edition", "isbn, edition")
        );
        assert_eq!(fk.on_update, "CASCADE");

        let view = table_details(&conn, "main", "recent").unwrap();
        assert_eq!(view.kind, "view");
        assert_eq!(view.columns.len(), 1);
        assert!(view.indexes.is_empty() && view.foreign_keys.is_empty());

        assert_eq!(
            table_details(&conn, "main", "nope").unwrap_err().to_string(),
            "Table main.nope does not exist"
        );
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }

    #[test]
    fn estimates_rows_only_after_analyze() {
        let path = temp_db("estimate", SCHEMA);
        let conn = open(&path, false);
        assert_eq!(table_details(&conn, "main", "authors").unwrap().row_estimate, None);
        conn.execute_batch("ANALYZE").unwrap();
        assert_eq!(table_details(&conn, "main", "authors").unwrap().row_estimate, Some(2));
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
