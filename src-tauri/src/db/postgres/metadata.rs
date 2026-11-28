use super::PgConn;
use crate::db::graph::{self, ColumnRow, KeyRow};
use crate::error::{AppError, AppResult};
use crate::model::*;

impl PgConn {
    pub async fn server_version(&self) -> AppResult<String> {
        let row = self.client.query_one("SELECT version()", &[]).await?;
        Ok(row.get(0))
    }

    pub async fn list_databases(&self) -> AppResult<Vec<String>> {
        let rows = self
            .client
            .query(
                "SELECT datname::text FROM pg_database
                 WHERE datallowconn AND NOT datistemplate AND has_database_privilege(datname, 'CONNECT')
                 ORDER BY datname",
                &[],
            )
            .await?;
        Ok(rows.iter().map(|row| row.get(0)).collect())
    }

    pub async fn list_schemas(&self) -> AppResult<Vec<String>> {
        let rows = self
            .client
            .query(
                r"SELECT nspname::text FROM pg_namespace
                  WHERE nspname NOT LIKE 'pg\_%' AND has_schema_privilege(oid, 'USAGE')
                  ORDER BY nspname <> 'public', nspname = 'information_schema', nspname",
                &[],
            )
            .await?;
        Ok(rows.iter().map(|row| row.get(0)).collect())
    }

    pub async fn list_objects(&self, schema: &str) -> AppResult<Vec<DbObject>> {
        let rows = self
            .client
            .query(
                "SELECT c.relname::text, c.relkind::text FROM pg_class c
                 JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = $1 AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                 ORDER BY c.relname",
                &[&schema],
            )
            .await?;
        Ok(rows
            .iter()
            .map(|row| DbObject {
                name: row.get(0),
                kind: relkind(row.get(1)),
            })
            .collect())
    }

    /// Total size (rows, indexes, TOAST) of each table and materialized view of the schema
    pub async fn table_sizes(&self, schema: &str) -> AppResult<std::collections::HashMap<String, i64>> {
        let rows = self
            .client
            .query(
                "SELECT c.relname::text, pg_total_relation_size(c.oid)::int8 FROM pg_class c
                 JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = $1 AND c.relkind IN ('r', 'm')",
                &[&schema],
            )
            .await?;
        Ok(rows.iter().map(|row| (row.get(0), row.get(1))).collect())
    }

    /// Where a table's bytes go: its rows (main fork), indexes and TOAST, plus each index
    pub async fn table_storage(&self, schema: &str, table: &str) -> AppResult<TableStorage> {
        let row = self
            .client
            .query_opt(
                "SELECT c.oid, pg_total_relation_size(c.oid)::int8, pg_relation_size(c.oid)::int8,
                        pg_indexes_size(c.oid)::int8,
                        CASE WHEN c.reltoastrelid = 0 THEN 0 ELSE pg_total_relation_size(c.reltoastrelid) END::int8,
                        CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::int8 END
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'm')",
                &[&schema, &table],
            )
            .await?
            .ok_or_else(|| AppError::msg(format!("Table {schema}.{table} does not exist")))?;
        let oid: u32 = row.get(0);
        let indexes = self
            .client
            .query(
                "SELECT i.relname::text, pg_relation_size(i.oid)::int8 FROM pg_index x
                 JOIN pg_class i ON i.oid = x.indexrelid
                 WHERE x.indrelid = $1 ORDER BY 2 DESC, 1",
                &[&oid],
            )
            .await?;
        Ok(TableStorage {
            total: row.get(1),
            data: row.get(2),
            indexes: row.get(3),
            external: row.get(4),
            rows: row.get(5),
            index_sizes: indexes
                .iter()
                .map(|index| IndexSize {
                    name: index.get(0),
                    bytes: index.get(1),
                })
                .collect(),
        })
    }

    /// Tables (not partitions) and the foreign keys between them, in two queries
    pub async fn schema_graph(&self, schema: &str) -> AppResult<SchemaGraph> {
        let columns = self
            .client
            .query(
                "SELECT c.relname::text, a.attname::text, format_type(a.atttypid, a.atttypmod),
                        COALESCE(a.attnum = ANY(pk.conkey), false)
                 FROM pg_class c
                 JOIN pg_namespace n ON n.oid = c.relnamespace
                 JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
                 LEFT JOIN pg_constraint pk ON pk.conrelid = c.oid AND pk.contype = 'p'
                 WHERE n.nspname = $1 AND c.relkind IN ('r', 'p') AND NOT c.relispartition
                 ORDER BY c.relname, a.attnum",
                &[&schema],
            )
            .await?
            .iter()
            .map(|row| ColumnRow {
                table: row.get(0),
                name: row.get(1),
                data_type: row.get(2),
                is_primary_key: row.get(3),
            })
            .collect();
        let keys = self
            .client
            .query(
                "SELECT sc.relname::text, con.conname::text, a.attname::text, fc.relname::text, fa.attname::text
                 FROM pg_constraint con
                 JOIN pg_class sc ON sc.oid = con.conrelid
                 JOIN pg_namespace n ON n.oid = sc.relnamespace
                 JOIN pg_class fc ON fc.oid = con.confrelid AND fc.relnamespace = sc.relnamespace
                 CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(attnum, refnum, ord)
                 JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum
                 JOIN pg_attribute fa ON fa.attrelid = con.confrelid AND fa.attnum = k.refnum
                 WHERE n.nspname = $1 AND con.contype = 'f'
                 ORDER BY sc.relname, con.conname, k.ord",
                &[&schema],
            )
            .await?
            .iter()
            .map(|row| KeyRow {
                table: row.get(0),
                key: row.get(1),
                column: row.get(2),
                ref_table: row.get(3),
                ref_column: row.get(4),
            })
            .collect();
        Ok(graph::build(columns, keys))
    }

    pub async fn table_details(&self, schema: &str, table: &str) -> AppResult<TableDetails> {
        let header = self
            .client
            .query_opt(
                "SELECT c.oid, c.relkind::text,
                        CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples::int8 END,
                        CASE WHEN c.relkind IN ('r', 'p', 'm') THEN pg_total_relation_size(c.oid)::int8 END,
                        obj_description(c.oid, 'pg_class')
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE n.nspname = $1 AND c.relname = $2",
                &[&schema, &table],
            )
            .await?
            .ok_or_else(|| AppError::msg(format!("Table {schema}.{table} does not exist")))?;
        let oid: u32 = header.get(0);

        let columns = self
            .client
            .query(
                "SELECT a.attname::text, format_type(a.atttypid, a.atttypmod), NOT a.attnotnull,
                        pg_get_expr(d.adbin, d.adrelid), COALESCE(a.attnum = ANY(pk.conkey), false),
                        a.attidentity::text <> '', a.attgenerated::text <> '', col_description(a.attrelid, a.attnum)
                 FROM pg_attribute a
                 LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
                 LEFT JOIN pg_constraint pk ON pk.conrelid = a.attrelid AND pk.contype = 'p'
                 WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
                 ORDER BY a.attnum",
                &[&oid],
            )
            .await?
            .iter()
            .map(|row| ColumnDetail {
                name: row.get(0),
                data_type: row.get(1),
                nullable: row.get(2),
                default: row.get(3),
                is_primary_key: row.get(4),
                is_identity: row.get(5),
                is_generated: row.get(6),
                comment: row.get(7),
            })
            .collect();

        let indexes = self
            .client
            .query(
                "SELECT i.relname::text,
                        COALESCE((SELECT string_agg(a.attname::text, ', ' ORDER BY k.ord)
                                  FROM unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
                                  JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k.attnum), ''),
                        ix.indisunique, ix.indisprimary, am.amname::text, pg_get_indexdef(ix.indexrelid)
                 FROM pg_index ix
                 JOIN pg_class i ON i.oid = ix.indexrelid
                 JOIN pg_am am ON am.oid = i.relam
                 WHERE ix.indrelid = $1
                 ORDER BY ix.indisprimary DESC, i.relname",
                &[&oid],
            )
            .await?
            .iter()
            .map(|row| IndexDetail {
                name: row.get(0),
                columns: row.get(1),
                is_unique: row.get(2),
                is_primary: row.get(3),
                method: row.get(4),
                definition: row.get(5),
            })
            .collect();

        let foreign_keys = self
            .client
            .query(
                "SELECT con.conname::text,
                        (SELECT string_agg(a.attname::text, ', ' ORDER BY k.ord)
                         FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
                         JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.attnum),
                        fn.nspname::text, fc.relname::text,
                        (SELECT string_agg(a.attname::text, ', ' ORDER BY k.ord)
                         FROM unnest(con.confkey) WITH ORDINALITY AS k(attnum, ord)
                         JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.attnum),
                        con.confupdtype::text, con.confdeltype::text
                 FROM pg_constraint con
                 JOIN pg_class fc ON fc.oid = con.confrelid
                 JOIN pg_namespace fn ON fn.oid = fc.relnamespace
                 WHERE con.conrelid = $1 AND con.contype = 'f'
                 ORDER BY con.conname",
                &[&oid],
            )
            .await?
            .iter()
            .map(|row| ForeignKeyDetail {
                name: row.get(0),
                columns: row.get::<_, Option<String>>(1).unwrap_or_default(),
                ref_schema: row.get(2),
                ref_table: row.get(3),
                ref_columns: row.get::<_, Option<String>>(4).unwrap_or_default(),
                on_update: fk_action(row.get(5)),
                on_delete: fk_action(row.get(6)),
            })
            .collect();

        Ok(TableDetails {
            schema: schema.to_string(),
            name: table.to_string(),
            kind: relkind(header.get(1)),
            columns,
            indexes,
            foreign_keys,
            row_estimate: header.get(2),
            size_bytes: header.get(3),
            comment: header.get(4),
        })
    }
}

fn relkind(kind: &str) -> &'static str {
    match kind {
        "v" => "view",
        "m" => "materialized_view",
        "f" => "foreign_table",
        _ => "table",
    }
}

fn fk_action(code: &str) -> String {
    match code {
        "r" => "RESTRICT",
        "c" => "CASCADE",
        "n" => "SET NULL",
        "d" => "SET DEFAULT",
        _ => "NO ACTION",
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_relation_kinds() {
        assert_eq!(relkind("r"), "table");
        assert_eq!(relkind("p"), "table"); // partitioned table
        assert_eq!(relkind("v"), "view");
        assert_eq!(relkind("m"), "materialized_view");
        assert_eq!(relkind("f"), "foreign_table");
    }

    #[test]
    fn maps_foreign_key_actions() {
        assert_eq!(fk_action("a"), "NO ACTION");
        assert_eq!(fk_action("r"), "RESTRICT");
        assert_eq!(fk_action("c"), "CASCADE");
        assert_eq!(fk_action("n"), "SET NULL");
        assert_eq!(fk_action("d"), "SET DEFAULT");
    }
}
