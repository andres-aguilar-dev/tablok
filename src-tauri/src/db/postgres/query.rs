use std::collections::{HashMap, HashSet};
use std::time::Instant;

use tokio_postgres::SimpleQueryMessage;

use super::PgConn;
use super::values::{category, display_value};
use crate::error::AppResult;
use crate::model::*;

impl PgConn {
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
}
