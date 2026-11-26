use tokio_postgres::types::ToSql;

use super::PgConn;
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

impl PgConn {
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
