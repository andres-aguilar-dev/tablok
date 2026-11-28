//! The schema diagram's graph, put together from the rows every engine reads in two queries

use std::collections::HashSet;

use crate::model::*;

/// A column of a table. The rows come ordered by table, and by position within it.
pub struct ColumnRow {
    pub table: String,
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
}

/// One column pair of a foreign key. The pairs of a key come together, in order.
pub struct KeyRow {
    pub table: String,
    /// Identifies the key within its table (constraint name, or SQLite's key id)
    pub key: String,
    pub column: String,
    pub ref_table: String,
    pub ref_column: String,
}

pub fn build(columns: Vec<ColumnRow>, keys: Vec<KeyRow>) -> SchemaGraph {
    let mut tables: Vec<GraphTable> = Vec::new();
    for row in columns {
        if tables.last().is_none_or(|last| last.name != row.table) {
            tables.push(GraphTable {
                name: row.table,
                columns: Vec::new(),
            });
        }
        if let Some(table) = tables.last_mut() {
            table.columns.push(GraphColumn {
                name: row.name,
                data_type: row.data_type,
                is_primary_key: row.is_primary_key,
            });
        }
    }

    let mut foreign_keys: Vec<GraphForeignKey> = Vec::new();
    let mut current: Option<(String, String)> = None;
    for row in keys {
        let id = (row.table, row.key);
        if current.as_ref() != Some(&id) {
            foreign_keys.push(GraphForeignKey {
                table: id.0.clone(),
                columns: Vec::new(),
                ref_table: row.ref_table,
                ref_columns: Vec::new(),
            });
            current = Some(id);
        }
        if let Some(key) = foreign_keys.last_mut() {
            key.columns.push(row.column);
            key.ref_columns.push(row.ref_column);
        }
    }

    // A key to a table outside the graph (another schema, a partition, a missing SQLite table) has nothing to point at
    let names: HashSet<&str> = tables.iter().map(|table| table.name.as_str()).collect();
    foreign_keys.retain(|key| names.contains(key.table.as_str()) && names.contains(key.ref_table.as_str()));
    SchemaGraph { tables, foreign_keys }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn column(table: &str, name: &str, is_primary_key: bool) -> ColumnRow {
        ColumnRow {
            table: table.into(),
            name: name.into(),
            data_type: "int".into(),
            is_primary_key,
        }
    }

    fn pair(table: &str, key: &str, column: &str, ref_table: &str, ref_column: &str) -> KeyRow {
        KeyRow {
            table: table.into(),
            key: key.into(),
            column: column.into(),
            ref_table: ref_table.into(),
            ref_column: ref_column.into(),
        }
    }

    #[test]
    fn groups_columns_by_table_and_key_pairs_by_key() {
        let graph = build(
            vec![
                column("a", "id", true),
                column("a", "x", true),
                column("b", "id", true),
                column("b", "a_id", false),
                column("b", "a_x", false),
            ],
            vec![
                pair("b", "fk", "a_id", "a", "id"),
                pair("b", "fk", "a_x", "a", "x"),
                // Same name on another table: another key
                pair("a", "fk", "x", "a", "id"),
                pair("b", "other", "id", "elsewhere", "id"),
            ],
        );
        let names: Vec<_> = graph
            .tables
            .iter()
            .map(|t| (t.name.as_str(), t.columns.len()))
            .collect();
        assert_eq!(names, [("a", 2), ("b", 3)]);
        assert_eq!(
            graph.foreign_keys,
            [
                GraphForeignKey {
                    table: "b".into(),
                    columns: vec!["a_id".into(), "a_x".into()],
                    ref_table: "a".into(),
                    ref_columns: vec!["id".into(), "x".into()],
                },
                GraphForeignKey {
                    table: "a".into(),
                    columns: vec!["x".into()],
                    ref_table: "a".into(),
                    ref_columns: vec!["id".into()],
                },
            ]
        );
    }
}
