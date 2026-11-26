use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::config::SslMode as PgSslMode;
use tokio_postgres::types::{ToSql, Type};
use tokio_postgres::{AsyncMessage, CancelToken, Client, SimpleQueryMessage};

use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

pub struct PgConn {
    pub client: Client,
    /// Server notices (RAISE NOTICE, warnings) from the last query
    notices: Arc<Mutex<Vec<String>>>,
}

pub struct PgCancel {
    token: CancelToken,
    tls: MakeTlsConnector,
}

impl PgCancel {
    pub async fn cancel(&self) -> AppResult<()> {
        Ok(self.token.cancel_query(self.tls.clone()).await?)
    }
}

pub async fn connect(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<(PgConn, PgCancel)> {
    let mut pg = tokio_postgres::Config::new();
    pg.host(&config.host)
        .port(config.port)
        .user(&config.username)
        .password(password)
        .dbname(database)
        .application_name("Tablok")
        .connect_timeout(Duration::from_secs(10))
        .ssl_mode(match config.ssl_mode {
            SslMode::Disable => PgSslMode::Disable,
            SslMode::Prefer => PgSslMode::Prefer,
            SslMode::Require => PgSslMode::Require,
        });

    // Same as libpq with sslmode=require: encryption without validating the certificate
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()?;
    let tls = MakeTlsConnector::new(tls);

    let (client, mut connection) = pg.connect(tls.clone()).await?;
    let notices = Arc::new(Mutex::new(Vec::new()));
    let sink = notices.clone();
    tokio::spawn(async move {
        let mut messages = futures_util::stream::poll_fn(move |cx| connection.poll_message(cx));
        while let Some(message) = messages.next().await {
            match message {
                Ok(AsyncMessage::Notice(notice)) => {
                    sink.lock()
                        .unwrap()
                        .push(format!("{}: {}", notice.severity(), notice.message()));
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });

    let cancel = PgCancel {
        token: client.cancel_token(),
        tls,
    };
    Ok((PgConn { client, notices }, cancel))
}

impl PgConn {
    pub fn is_closed(&self) -> bool {
        self.client.is_closed()
    }

    fn take_notices(&self) -> Vec<String> {
        std::mem::take(&mut *self.notices.lock().unwrap())
    }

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

    /// SELECT with a row cap: through a cursor, only the first `limit` rows are transferred
    pub async fn run_select(&mut self, sql: &str, limit: usize) -> AppResult<QueryResult> {
        let started = Instant::now();
        self.take_notices();

        let statement = self.client.prepare(sql).await?;
        let sources = self.resolve_sources(statement.columns()).await.unwrap_or_default();
        let columns: Vec<ResultColumn> = statement
            .columns()
            .iter()
            .map(|column| ResultColumn {
                name: column.name().to_string(),
                type_name: column.type_().name().to_string(),
                category: category(column.type_()),
                source: column
                    .table_oid()
                    .zip(column.column_id())
                    .and_then(|key| sources.get(&key).cloned()),
            })
            .collect();
        drop(statement);

        // The newline before the `;` keeps a trailing `--` comment from swallowing the rest
        let batch = format!(
            "BEGIN;\nDECLARE ot_cursor NO SCROLL CURSOR FOR\n{sql}\n;\nFETCH FORWARD {} FROM ot_cursor;\nCLOSE ot_cursor;\nCOMMIT;",
            limit + 1
        );
        let messages = match self.client.simple_query(&batch).await {
            Ok(messages) => messages,
            Err(error) => {
                let _ = self.client.batch_execute("ROLLBACK").await;
                return Err(error.into());
            }
        };

        let bools: Vec<bool> = columns.iter().map(|c| c.category == "bool").collect();
        let mut rows: Vec<Vec<Option<String>>> = messages
            .iter()
            .filter_map(|message| match message {
                SimpleQueryMessage::Row(row) => Some(
                    (0..row.len())
                        .map(|i| row.get(i).map(|value| display_value(value, bools[i])))
                        .collect(),
                ),
                _ => None,
            })
            .collect();
        let has_more = rows.len() > limit;
        rows.truncate(limit);

        Ok(QueryResult {
            kind: "rows",
            columns,
            rows,
            has_more,
            rows_affected: None,
            elapsed_ms: started.elapsed().as_millis() as u64,
            messages: self.take_notices(),
        })
    }

    /// Script or non-SELECT statement: runs as-is over the simple query protocol
    pub async fn run_script(&mut self, sql: &str, limit: usize) -> AppResult<QueryResult> {
        let started = Instant::now();
        self.take_notices();
        let messages = self.client.simple_query(sql).await?;

        let mut columns: Vec<ResultColumn> = Vec::new();
        let mut rows = Vec::new();
        let mut has_more = false;
        let mut affected = 0u64;
        let mut log = Vec::new();
        for message in messages {
            match message {
                SimpleQueryMessage::RowDescription(description) => {
                    columns = description
                        .iter()
                        .map(|column| ResultColumn {
                            name: column.name().to_string(),
                            type_name: String::new(),
                            category: "text",
                            source: None,
                        })
                        .collect();
                    rows.clear();
                    has_more = false;
                }
                SimpleQueryMessage::Row(row) => {
                    if rows.len() < limit {
                        rows.push((0..row.len()).map(|i| row.get(i).map(str::to_string)).collect());
                    } else {
                        has_more = true;
                    }
                }
                SimpleQueryMessage::CommandComplete(count) => {
                    affected += count;
                    log.push(format!("Statement {}: {count} row(s)", log.len() + 1));
                }
                _ => {}
            }
        }

        let mut messages = self.take_notices();
        messages.extend(log);
        Ok(QueryResult {
            kind: if columns.is_empty() { "command" } else { "rows" },
            columns,
            rows,
            has_more,
            rows_affected: Some(affected),
            elapsed_ms: started.elapsed().as_millis() as u64,
            messages,
        })
    }

    /// Source table and column of each result column
    async fn resolve_sources(
        &self,
        columns: &[tokio_postgres::Column],
    ) -> AppResult<HashMap<(u32, i16), ColumnSource>> {
        let oids: Vec<u32> = columns
            .iter()
            .filter_map(|column| column.table_oid())
            .filter(|oid| *oid != 0)
            .collect::<HashSet<_>>()
            .into_iter()
            .collect();
        if oids.is_empty() {
            return Ok(HashMap::new());
        }
        let rows = self
            .client
            .query(
                "SELECT c.oid, a.attnum, n.nspname::text, c.relname::text, a.attname::text
                 FROM pg_class c
                 JOIN pg_namespace n ON n.oid = c.relnamespace
                 JOIN pg_attribute a ON a.attrelid = c.oid
                 WHERE c.oid = ANY($1) AND a.attnum > 0 AND NOT a.attisdropped",
                &[&oids],
            )
            .await?;
        Ok(rows
            .iter()
            .map(|row| {
                let source = ColumnSource {
                    schema: row.get(2),
                    table: row.get(3),
                    column: row.get(4),
                };
                ((row.get(0), row.get(1)), source)
            })
            .collect())
    }

    /// Applies the edits in a transaction: each UPDATE must touch exactly one row
    pub async fn apply_changes(&mut self, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
        let details = self.table_details(schema, table).await?;
        let target = format!(
            "{}.{}",
            quote_ident(schema, Engine::Postgres),
            quote_ident(table, Engine::Postgres)
        );
        let transaction = self.client.transaction().await?;
        let mut total = 0;

        for (index, change) in changes.iter().enumerate() {
            let mut params: Vec<Option<String>> = Vec::new();
            let assign = |cell: &CellValue, params: &mut Vec<Option<String>>, is_key: bool| -> AppResult<String> {
                let column = details
                    .column(&cell.column)
                    .ok_or_else(|| AppError::msg(format!("Column {} does not exist in {table}", cell.column)))?;
                let name = quote_ident(&column.name, Engine::Postgres);
                if is_key && cell.value.is_none() {
                    return Ok(format!("{name} IS NULL"));
                }
                // The value is sent as text and the server casts it to the column's type
                params.push(cell.value.clone());
                Ok(format!(
                    "{name} = CAST(${}::text AS {})",
                    params.len(),
                    column.data_type
                ))
            };
            let sets = change
                .values
                .iter()
                .map(|cell| assign(cell, &mut params, false))
                .collect::<AppResult<Vec<_>>>()?;
            let filters = change
                .key
                .iter()
                .map(|cell| assign(cell, &mut params, true))
                .collect::<AppResult<Vec<_>>>()?;
            if sets.is_empty() || filters.is_empty() {
                continue;
            }

            let sql = format!(
                "UPDATE {target} SET {} WHERE {}",
                sets.join(", "),
                filters.join(" AND ")
            );
            let refs: Vec<&(dyn ToSql + Sync)> = params.iter().map(|p| p as &(dyn ToSql + Sync)).collect();
            let count = transaction.execute(&sql, &refs).await?;
            if count != 1 {
                return Err(AppError::msg(format!(
                    "Row {} would affect {count} rows (expected 1). No changes were saved.",
                    index + 1
                )));
            }
            total += count;
        }

        transaction.commit().await?;
        Ok(total)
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

fn category(ty: &Type) -> &'static str {
    match *ty {
        Type::BOOL => "bool",
        Type::INT2
        | Type::INT4
        | Type::INT8
        | Type::FLOAT4
        | Type::FLOAT8
        | Type::NUMERIC
        | Type::MONEY
        | Type::OID => "number",
        Type::DATE | Type::TIME | Type::TIMETZ | Type::TIMESTAMP | Type::TIMESTAMPTZ | Type::INTERVAL => "datetime",
        Type::JSON | Type::JSONB => "json",
        Type::UUID => "uuid",
        Type::BYTEA => "binary",
        _ => "text",
    }
}

/// In text mode Postgres sends booleans as `t`/`f`
fn display_value(value: &str, is_bool: bool) -> String {
    match (is_bool, value) {
        (true, "t") => "true".to_string(),
        (true, "f") => "false".to_string(),
        _ => value.to_string(),
    }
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

    #[test]
    fn categorizes_types() {
        assert_eq!(category(&Type::BOOL), "bool");
        for ty in [Type::INT2, Type::INT8, Type::NUMERIC, Type::FLOAT8, Type::MONEY] {
            assert_eq!(category(&ty), "number", "{ty}");
        }
        for ty in [Type::DATE, Type::TIMESTAMPTZ, Type::INTERVAL] {
            assert_eq!(category(&ty), "datetime", "{ty}");
        }
        assert_eq!(category(&Type::JSONB), "json");
        assert_eq!(category(&Type::UUID), "uuid");
        assert_eq!(category(&Type::BYTEA), "binary");
        for ty in [Type::TEXT, Type::VARCHAR, Type::INT4_ARRAY, Type::INET] {
            assert_eq!(category(&ty), "text", "{ty}");
        }
    }

    #[test]
    fn shows_text_mode_booleans_as_words() {
        assert_eq!(display_value("t", true), "true");
        assert_eq!(display_value("f", true), "false");
        // Only boolean columns: a text column holding "t" stays as-is
        assert_eq!(display_value("t", false), "t");
        assert_eq!(display_value("{t,f}", true), "{t,f}");
    }
}
