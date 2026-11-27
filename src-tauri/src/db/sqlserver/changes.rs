use tiberius::ToSql;

use super::MsClient;
use super::metadata::table_details_with_casts;
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

pub async fn apply_changes(client: &mut MsClient, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
    let (details, casts) = table_details_with_casts(client, schema, table).await?;
    let target = format!(
        "{}.{}",
        quote_ident(schema, Engine::Sqlserver),
        quote_ident(table, Engine::Sqlserver)
    );

    let mut statements = Vec::new();
    for change in changes {
        let mut params: Vec<Option<String>> = Vec::new();
        let mut assign = |cell: &CellValue, is_key: bool| -> AppResult<String> {
            let column = details
                .column(&cell.column)
                .ok_or_else(|| AppError::msg(format!("Column {} does not exist in {table}", cell.column)))?;
            let name = quote_ident(&column.name, Engine::Sqlserver);
            if is_key && cell.value.is_none() {
                return Ok(format!("{name} IS NULL"));
            }
            // Never `column.data_type`: for an alias type that is a name chosen by whoever created it
            let cast = casts
                .get(&column.name)
                .ok_or_else(|| AppError::msg(format!("Column {} has no known type", cell.column)))?;
            params.push(cell.value.as_deref().map(|value| cast_input(value, cast)));
            Ok(format!("{name} = CAST(@P{} AS {cast})", params.len()))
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
        statements.push((sql, params));
    }

    client.begin_transaction().await?;
    let mut total = 0;
    for (index, (sql, params)) in statements.iter().enumerate() {
        let refs: Vec<&dyn ToSql> = params.iter().map(|p| p as &dyn ToSql).collect();
        let result = match client.execute(sql.as_str(), &refs).await {
            Ok(result) => result,
            Err(error) => {
                let _ = client.rollback_transaction().await;
                return Err(error.into());
            }
        };
        let count = result.total();
        if count != 1 {
            let _ = client.rollback_transaction().await;
            return Err(AppError::msg(format!(
                "Row {} would affect {count} rows (expected 1). No changes were saved.",
                index + 1
            )));
        }
        total += count;
    }
    client.commit_transaction().await?;
    Ok(total)
}

/// `datetime`/`smalldatetime` interpret `YYYY-MM-DD hh:mm` according to the session language;
/// with the ISO 8601 `T` it is always parsed the same way.
fn cast_input(value: &str, data_type: &str) -> String {
    let bytes = value.as_bytes();
    let is_legacy_datetime = matches!(data_type, "datetime" | "smalldatetime");
    if is_legacy_datetime && bytes.len() > 11 && bytes[4] == b'-' && bytes[7] == b'-' && bytes[10] == b' ' {
        return format!("{}T{}", &value[..10], &value[11..]);
    }
    value.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_legacy_datetimes_in_iso_format() {
        assert_eq!(cast_input("2024-03-05 10:20:30", "datetime"), "2024-03-05T10:20:30");
        assert_eq!(cast_input("2024-03-05 10:20", "smalldatetime"), "2024-03-05T10:20");
        assert_eq!(
            cast_input("2024-03-05 10:20:30.123", "datetime"),
            "2024-03-05T10:20:30.123"
        );
        // Other types and other shapes are sent unchanged
        assert_eq!(cast_input("2024-03-05 10:20:30", "datetime2(7)"), "2024-03-05 10:20:30");
        assert_eq!(cast_input("2024-03-05", "datetime"), "2024-03-05");
        assert_eq!(cast_input("05/03/2024 10:20", "datetime"), "05/03/2024 10:20");
        assert_eq!(cast_input("ñandú-ñ-ñ ", "datetime"), "ñandú-ñ-ñ ");
    }
}
