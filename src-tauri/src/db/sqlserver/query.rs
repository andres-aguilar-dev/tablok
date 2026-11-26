use std::time::Instant;

use futures_util::TryStreamExt;
use tiberius::QueryItem;

use super::MsClient;
use super::values::{category, fallback_type_name, row_values};
use crate::error::AppResult;
use crate::model::*;
use crate::sql::{first_word, split_go_batches, split_statements};

/// Exact type and source table of each column, without running the query
struct Described {
    name: String,
    type_name: String,
    source: Option<ColumnSource>,
}

async fn describe(client: &mut MsClient, sql: &str) -> AppResult<Vec<Described>> {
    let rows = client
        .query(
            "EXEC sp_describe_first_result_set @tsql = @P1, @params = NULL, @browse_information_mode = 1",
            &[&sql],
        )
        .await?
        .into_first_result()
        .await?;
    Ok(rows
        .iter()
        // Browse mode adds hidden (key) columns that are not part of the result
        .filter(|row| !row.get::<bool, _>("is_hidden").unwrap_or(false))
        .map(|row| {
            let get = |name: &str| row.get::<&str, _>(name).map(str::to_string);
            let source = match (get("source_schema"), get("source_table"), get("source_column")) {
                (Some(schema), Some(table), Some(column)) => Some(ColumnSource { schema, table, column }),
                _ => None,
            };
            Described {
                name: get("name").unwrap_or_default(),
                type_name: get("system_type_name").unwrap_or_default(),
                source,
            }
        })
        .collect())
}

fn result_columns(columns: &[tiberius::Column], described: &[Described]) -> Vec<ResultColumn> {
    // sp_describe_first_result_set is only useful if it describes exactly these columns
    let matches = described.len() == columns.len() && described.iter().zip(columns).all(|(d, c)| d.name == c.name());
    columns
        .iter()
        .enumerate()
        .map(|(index, column)| {
            let (type_name, source) = match matches {
                true => (described[index].type_name.clone(), described[index].source.clone()),
                false => (fallback_type_name(column.column_type()), None),
            };
            ResultColumn {
                name: column.name().to_string(),
                category: category(&type_name),
                type_name,
                source,
            }
        })
        .collect()
}

/// SELECT with a row cap. The server applies the cap via `SET ROWCOUNT`, so the stream doesn't
/// have to be cut off midway (cancelling with an attention is unreliable on large tables).
pub async fn run_select(client: &mut MsClient, sql: &str, limit: usize) -> AppResult<QueryResult> {
    let started = Instant::now();
    let described = describe(client, sql).await.unwrap_or_default();

    client
        .simple_query(format!("SET ROWCOUNT {}", limit + 1))
        .await?
        .into_results()
        .await?;
    let result = read_rows(client, sql, &described).await;
    // Always reset, even if the query fails: otherwise it would affect the session's UPDATEs
    let reset = client.simple_query("SET ROWCOUNT 0").await;
    let (columns, mut rows) = result?;
    reset?.into_results().await?;

    let has_more = rows.len() > limit;
    rows.truncate(limit);
    Ok(QueryResult {
        kind: "rows",
        columns,
        rows,
        has_more,
        rows_affected: None,
        elapsed_ms: started.elapsed().as_millis() as u64,
        messages: Vec::new(),
    })
}

async fn read_rows(
    client: &mut MsClient,
    sql: &str,
    described: &[Described],
) -> AppResult<(Vec<ResultColumn>, Vec<Vec<Option<String>>>)> {
    let mut stream = client.simple_query(sql).await?;
    let mut columns = Vec::new();
    let mut rows = Vec::new();
    while let Some(item) = stream.try_next().await? {
        match item {
            QueryItem::Metadata(meta) if meta.result_index() == 0 => {
                columns = result_columns(meta.columns(), described)
            }
            QueryItem::Row(row) if row.result_index() == 0 => rows.push(row_values(&row)),
            _ => {}
        }
    }
    Ok((columns, rows))
}

/// Script or non-SELECT statement. If any statement returns rows, the rows of the last result
/// are shown; otherwise, the affected row counts.
pub async fn run_script(client: &mut MsClient, sql: &str, limit: usize) -> AppResult<QueryResult> {
    let started = Instant::now();
    let mut columns = Vec::new();
    let mut rows = Vec::new();
    let mut has_more = false;
    let mut affected: Option<u64> = None;
    let mut messages = Vec::new();

    for (index, batch) in split_go_batches(sql).iter().enumerate() {
        let returns_rows = split_statements(batch, Engine::Sqlserver).iter().any(|statement| {
            let word = first_word(statement, Engine::Sqlserver);
            matches!(word.as_str(), "SELECT" | "WITH" | "EXEC" | "EXECUTE") || word.starts_with("SP_")
        });

        if returns_rows {
            let mut stream = client.simple_query(batch.as_str()).await?;
            while let Some(item) = stream.try_next().await? {
                match item {
                    QueryItem::Metadata(meta) => {
                        columns = result_columns(meta.columns(), &[]);
                        rows.clear();
                        has_more = false;
                    }
                    QueryItem::Row(row) if rows.len() < limit => rows.push(row_values(&row)),
                    QueryItem::Row(_) => has_more = true,
                }
            }
            messages.push(format!("Batch {}: executed", index + 1));
        } else {
            let result = client.execute(batch.as_str(), &[]).await?;
            for count in result.rows_affected() {
                *affected.get_or_insert(0) += count;
                messages.push(format!("Batch {}: {count} row(s) affected", index + 1));
            }
            if result.rows_affected().is_empty() {
                messages.push(format!("Batch {}: executed", index + 1));
            }
        }
    }

    Ok(QueryResult {
        kind: if columns.is_empty() { "command" } else { "rows" },
        columns,
        rows,
        has_more,
        rows_affected: affected,
        elapsed_ms: started.elapsed().as_millis() as u64,
        messages,
    })
}
