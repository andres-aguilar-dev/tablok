use tiberius::Row;

use super::MsClient;
use crate::error::{AppError, AppResult};
use crate::model::*;

/// Reads a text value from a row (the catalogs' `sysname`/`nvarchar` columns)
fn text(row: &Row, index: usize) -> String {
    row.get::<&str, _>(index).unwrap_or_default().to_string()
}

fn opt_text(row: &Row, index: usize) -> Option<String> {
    row.get::<&str, _>(index).map(str::to_string)
}

pub async fn server_version(client: &mut MsClient) -> AppResult<String> {
    let row = client.simple_query("SELECT @@VERSION").await?.into_row().await?;
    Ok(row.map(|row| text(&row, 0)).unwrap_or_default())
}

pub async fn list_databases(client: &mut MsClient) -> AppResult<Vec<String>> {
    let rows = client
        .simple_query(
            "SELECT name FROM sys.databases WHERE HAS_DBACCESS(name) = 1 AND state = 0
             ORDER BY CASE WHEN database_id <= 4 THEN 1 ELSE 0 END, name",
        )
        .await?
        .into_first_result()
        .await?;
    Ok(rows.iter().map(|row| text(row, 0)).collect())
}

pub async fn list_schemas(client: &mut MsClient) -> AppResult<Vec<String>> {
    let rows = client
        .simple_query(
            "SELECT s.name FROM sys.schemas s
             WHERE s.name NOT IN ('sys', 'INFORMATION_SCHEMA', 'guest') AND s.name NOT LIKE 'db[_]%'
             ORDER BY CASE WHEN s.name = 'dbo' THEN 0 ELSE 1 END, s.name",
        )
        .await?
        .into_first_result()
        .await?;
    Ok(rows.iter().map(|row| text(row, 0)).collect())
}

pub async fn list_objects(client: &mut MsClient, schema: &str) -> AppResult<Vec<DbObject>> {
    let rows = client
        .query(
            "SELECT o.name, RTRIM(o.type) FROM sys.objects o
             WHERE o.schema_id = SCHEMA_ID(@P1) AND o.type IN ('U', 'V') AND o.is_ms_shipped = 0
             ORDER BY o.name",
            &[&schema],
        )
        .await?
        .into_first_result()
        .await?;
    Ok(rows
        .iter()
        .map(|row| DbObject {
            name: text(row, 0),
            kind: if text(row, 1) == "V" { "view" } else { "table" },
        })
        .collect())
}

/// SQL Server pages are 8 KB
const PAGE: i64 = 8192;

/// Reserved space (rows, indexes, LOB) of each user table of the schema. Needs VIEW DATABASE STATE.
pub async fn table_sizes(client: &mut MsClient, schema: &str) -> AppResult<std::collections::HashMap<String, i64>> {
    let rows = client
        .query(
            "SELECT o.name, SUM(ps.reserved_page_count) FROM sys.dm_db_partition_stats ps
             JOIN sys.objects o ON o.object_id = ps.object_id
             WHERE o.schema_id = SCHEMA_ID(@P1) AND o.type = 'U'
             GROUP BY o.name",
            &[&schema],
        )
        .await?
        .into_first_result()
        .await?;
    Ok(rows
        .iter()
        .map(|row| (text(row, 0), row.get::<i64, _>(1).unwrap_or_default() * PAGE))
        .collect())
}

/// Where a table's pages go: rows (heap or clustered index), nonclustered indexes, LOB / overflow
pub async fn table_storage(client: &mut MsClient, schema: &str, table: &str) -> AppResult<TableStorage> {
    let target = format!("[{}].[{}]", schema.replace(']', "]]"), table.replace(']', "]]"));
    let rows = client
        .query(
            "SELECT ps.index_id, i.name, SUM(ps.reserved_page_count),
                    SUM(ps.in_row_data_page_count + ps.row_overflow_used_page_count),
                    SUM(ps.lob_used_page_count), SUM(ps.used_page_count), SUM(ps.row_count)
             FROM sys.dm_db_partition_stats ps
             LEFT JOIN sys.indexes i ON i.object_id = ps.object_id AND i.index_id = ps.index_id
             WHERE ps.object_id = OBJECT_ID(@P1)
             GROUP BY ps.index_id, i.name",
            &[&target.as_str()],
        )
        .await?
        .into_first_result()
        .await?;
    if rows.is_empty() {
        return Err(AppError::msg(format!("Table {schema}.{table} does not exist")));
    }
    let num = |row: &Row, index: usize| row.get::<i64, _>(index).unwrap_or_default();
    let mut storage = TableStorage {
        total: Some(0),
        data: Some(0),
        indexes: Some(0),
        external: Some(0),
        ..Default::default()
    };
    let add = |slot: &mut Option<i64>, pages: i64| *slot = Some(slot.unwrap_or(0) + pages * PAGE);
    for row in &rows {
        let index_id: i32 = row.get(0).unwrap_or_default();
        add(&mut storage.total, num(row, 2));
        if index_id <= 1 {
            // The heap (0) or the clustered index (1) hold the rows
            add(&mut storage.data, num(row, 3));
            add(&mut storage.external, num(row, 4));
            storage.rows = Some(storage.rows.unwrap_or(0) + num(row, 6));
        } else {
            add(&mut storage.indexes, num(row, 5));
            storage.index_sizes.push(IndexSize {
                name: opt_text(row, 1).unwrap_or_default(),
                bytes: num(row, 5) * PAGE,
            });
        }
    }
    storage
        .index_sizes
        .sort_by(|a, b| b.bytes.cmp(&a.bytes).then_with(|| a.name.cmp(&b.name)));
    Ok(storage)
}

/// Full type of a column, as written in a CAST
fn full_type(name: &str, max_length: i16, precision: u8, scale: u8) -> String {
    let length = |divisor: i16| {
        if max_length == -1 {
            "max".to_string()
        } else {
            (max_length / divisor).to_string()
        }
    };
    match name {
        "varchar" | "char" | "varbinary" | "binary" => format!("{name}({})", length(1)),
        "nvarchar" | "nchar" => format!("{name}({})", length(2)),
        "decimal" | "numeric" => format!("{name}({precision},{scale})"),
        "datetime2" | "time" | "datetimeoffset" => format!("{name}({scale})"),
        _ => name.to_string(),
    }
}

pub async fn table_details(client: &mut MsClient, schema: &str, table: &str) -> AppResult<TableDetails> {
    let header = client
        .query(
            "SELECT o.object_id, RTRIM(o.type),
                    (SELECT CAST(SUM(p.rows) AS bigint) FROM sys.partitions p
                     WHERE p.object_id = o.object_id AND p.index_id IN (0, 1)),
                    (SELECT CAST(SUM(a.total_pages) * 8192 AS bigint) FROM sys.partitions p
                     JOIN sys.allocation_units a ON a.container_id = p.partition_id
                     WHERE p.object_id = o.object_id),
                    CAST(ep.value AS nvarchar(4000))
             FROM sys.objects o
             LEFT JOIN sys.extended_properties ep
                    ON ep.class = 1 AND ep.major_id = o.object_id AND ep.minor_id = 0 AND ep.name = 'MS_Description'
             WHERE o.schema_id = SCHEMA_ID(@P1) AND o.name = @P2",
            &[&schema, &table],
        )
        .await?
        .into_row()
        .await?
        .ok_or_else(|| AppError::msg(format!("Table {schema}.{table} does not exist")))?;
    let object_id: i32 = header.get(0).unwrap_or_default();
    let kind = if text(&header, 1) == "V" { "view" } else { "table" };
    let row_estimate: Option<i64> = header.get(2);
    let size_bytes: Option<i64> = header.get(3);
    let comment = opt_text(&header, 4);

    let columns = client
        .query(
            "SELECT c.name, t.name, c.max_length, c.precision, c.scale, c.is_nullable,
                    OBJECT_DEFINITION(c.default_object_id),
                    CAST(CASE WHEN EXISTS (
                        SELECT 1 FROM sys.indexes i
                        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                        WHERE i.object_id = c.object_id AND i.is_primary_key = 1 AND ic.column_id = c.column_id
                    ) THEN 1 ELSE 0 END AS bit),
                    c.is_identity, c.is_computed, CAST(ep.value AS nvarchar(4000))
             FROM sys.columns c
             JOIN sys.types t ON t.user_type_id = c.user_type_id
             LEFT JOIN sys.extended_properties ep
                    ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
             WHERE c.object_id = @P1
             ORDER BY c.column_id",
            &[&object_id],
        )
        .await?
        .into_first_result()
        .await?
        .iter()
        .map(|row| {
            let type_name = text(row, 1);
            let max_length: i16 = row.get(2).unwrap_or_default();
            let precision: u8 = row.get(3).unwrap_or_default();
            let scale: u8 = row.get(4).unwrap_or_default();
            ColumnDetail {
                name: text(row, 0),
                data_type: full_type(&type_name, max_length, precision, scale),
                nullable: row.get(5).unwrap_or(true),
                default: opt_text(row, 6),
                is_primary_key: row.get(7).unwrap_or(false),
                is_identity: row.get(8).unwrap_or(false),
                is_generated: row.get(9).unwrap_or(false),
                comment: opt_text(row, 10),
            }
        })
        .collect();

    // FOR XML PATH instead of STRING_AGG so it works on SQL Server 2012 and later
    let indexes = client
        .query(
            "SELECT i.name, i.type_desc, i.is_unique, i.is_primary_key,
                    ISNULL(STUFF((SELECT ', ' + c.name FROM sys.index_columns ic
                                  JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
                                  WHERE ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.is_included_column = 0
                                  ORDER BY ic.key_ordinal
                                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, ''), '')
             FROM sys.indexes i
             WHERE i.object_id = @P1 AND i.type > 0
             ORDER BY i.is_primary_key DESC, i.name",
            &[&object_id],
        )
        .await?
        .into_first_result()
        .await?
        .iter()
        .map(|row| IndexDetail {
            name: text(row, 0),
            method: text(row, 1).to_lowercase(),
            is_unique: row.get(2).unwrap_or(false),
            is_primary: row.get(3).unwrap_or(false),
            columns: text(row, 4),
            definition: None,
        })
        .collect();

    let foreign_keys = client
        .query(
            "SELECT fk.name,
                    ISNULL(STUFF((SELECT ', ' + c.name FROM sys.foreign_key_columns fkc
                                  JOIN sys.columns c ON c.object_id = fkc.parent_object_id AND c.column_id = fkc.parent_column_id
                                  WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id
                                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, ''), ''),
                    SCHEMA_NAME(rt.schema_id), rt.name,
                    ISNULL(STUFF((SELECT ', ' + c.name FROM sys.foreign_key_columns fkc
                                  JOIN sys.columns c ON c.object_id = fkc.referenced_object_id AND c.column_id = fkc.referenced_column_id
                                  WHERE fkc.constraint_object_id = fk.object_id ORDER BY fkc.constraint_column_id
                                  FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 2, ''), ''),
                    fk.update_referential_action_desc, fk.delete_referential_action_desc
             FROM sys.foreign_keys fk
             JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id
             WHERE fk.parent_object_id = @P1
             ORDER BY fk.name",
            &[&object_id],
        )
        .await?
        .into_first_result()
        .await?
        .iter()
        .map(|row| ForeignKeyDetail {
            name: text(row, 0),
            columns: text(row, 1),
            ref_schema: text(row, 2),
            ref_table: text(row, 3),
            ref_columns: text(row, 4),
            on_update: text(row, 5).replace('_', " "),
            on_delete: text(row, 6).replace('_', " "),
        })
        .collect();

    Ok(TableDetails {
        schema: schema.to_string(),
        name: table.to_string(),
        kind,
        columns,
        indexes,
        foreign_keys,
        row_estimate,
        size_bytes,
        comment,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_full_types_for_casts() {
        assert_eq!(full_type("varchar", 50, 0, 0), "varchar(50)");
        // max_length is in bytes: Unicode types use 2 per character
        assert_eq!(full_type("nvarchar", 100, 0, 0), "nvarchar(50)");
        assert_eq!(full_type("nchar", 20, 0, 0), "nchar(10)");
        assert_eq!(full_type("nvarchar", -1, 0, 0), "nvarchar(max)");
        assert_eq!(full_type("varbinary", -1, 0, 0), "varbinary(max)");
        assert_eq!(full_type("decimal", 9, 18, 4), "decimal(18,4)");
        assert_eq!(full_type("datetime2", 8, 27, 7), "datetime2(7)");
        assert_eq!(full_type("time", 5, 16, 3), "time(3)");
        assert_eq!(full_type("int", 4, 10, 0), "int");
        assert_eq!(full_type("datetime", 8, 23, 3), "datetime");
    }
}
