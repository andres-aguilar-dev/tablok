use std::collections::HashMap;

use tiberius::Row;

use super::MsClient;
use crate::db::graph::{self, ColumnRow, KeyRow};
use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::quote_ident;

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
pub async fn table_sizes(client: &mut MsClient, schema: &str) -> AppResult<HashMap<String, i64>> {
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

/// Type name that is safe to write in SQL. Alias type names are arbitrary text chosen by whoever
/// created them, so anything that is not a plain word goes in brackets.
fn safe_type_name(name: &str) -> String {
    let is_plain = !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_');
    if is_plain {
        name.to_string()
    } else {
        quote_ident(name, Engine::Sqlserver)
    }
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
        _ => safe_type_name(name),
    }
}

/// Type of a column as the catalogs describe it
struct ColumnType<'a> {
    name: &'a str,
    /// Alias (`CREATE TYPE ... FROM`) or CLR type: its name is not trusted
    is_user_defined: bool,
    /// System type an alias is based on. CLR types have none.
    base: Option<&'a str>,
    schema: Option<&'a str>,
    max_length: i16,
    precision: u8,
    scale: u8,
}

/// Type to CAST an edited value to. A user-defined name never gets here unquoted: aliases are
/// cast to their system base type, which the column's length, precision and scale already describe.
fn cast_type(column: &ColumnType) -> String {
    let ColumnType {
        max_length,
        precision,
        scale,
        ..
    } = *column;
    match (column.is_user_defined, column.base) {
        (false, _) => full_type(column.name, max_length, precision, scale),
        (true, Some(base)) => full_type(base, max_length, precision, scale),
        (true, None) => {
            let name = quote_ident(column.name, Engine::Sqlserver);
            match column.schema {
                Some(schema) => format!("{}.{name}", quote_ident(schema, Engine::Sqlserver)),
                None => name,
            }
        }
    }
}

/// User tables and the foreign keys between them, in two queries
pub async fn schema_graph(client: &mut MsClient, schema: &str) -> AppResult<SchemaGraph> {
    let columns = client
        .query(
            "SELECT t.name, c.name, ty.name, c.max_length, c.precision, c.scale,
                    CAST(CASE WHEN ic.column_id IS NULL THEN 0 ELSE 1 END AS bit)
             FROM sys.tables t
             JOIN sys.columns c ON c.object_id = t.object_id
             JOIN sys.types ty ON ty.user_type_id = c.user_type_id
             LEFT JOIN sys.indexes i ON i.object_id = t.object_id AND i.is_primary_key = 1
             LEFT JOIN sys.index_columns ic
                    ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.column_id = c.column_id
             WHERE t.schema_id = SCHEMA_ID(@P1) AND t.is_ms_shipped = 0
             ORDER BY t.name, c.column_id",
            &[&schema],
        )
        .await?
        .into_first_result()
        .await?
        .iter()
        .map(|row| ColumnRow {
            table: text(row, 0),
            name: text(row, 1),
            data_type: full_type(
                row.get(2).unwrap_or_default(),
                row.get(3).unwrap_or_default(),
                row.get(4).unwrap_or_default(),
                row.get(5).unwrap_or_default(),
            ),
            is_primary_key: row.get(6).unwrap_or(false),
        })
        .collect();
    let keys = client
        .query(
            "SELECT pt.name, fk.name, pc.name, rt.name, rc.name
             FROM sys.foreign_keys fk
             JOIN sys.foreign_key_columns fkc ON fkc.constraint_object_id = fk.object_id
             JOIN sys.tables pt ON pt.object_id = fk.parent_object_id
             JOIN sys.columns pc ON pc.object_id = fkc.parent_object_id AND pc.column_id = fkc.parent_column_id
             JOIN sys.tables rt ON rt.object_id = fk.referenced_object_id
             JOIN sys.columns rc ON rc.object_id = fkc.referenced_object_id AND rc.column_id = fkc.referenced_column_id
             WHERE pt.schema_id = SCHEMA_ID(@P1) AND rt.schema_id = pt.schema_id
             ORDER BY pt.name, fk.name, fkc.constraint_column_id",
            &[&schema],
        )
        .await?
        .into_first_result()
        .await?
        .iter()
        .map(|row| KeyRow {
            table: text(row, 0),
            key: text(row, 1),
            column: text(row, 2),
            ref_table: text(row, 3),
            ref_column: text(row, 4),
        })
        .collect();
    Ok(graph::build(columns, keys))
}

pub async fn table_details(client: &mut MsClient, schema: &str, table: &str) -> AppResult<TableDetails> {
    Ok(table_details_with_casts(client, schema, table).await?.0)
}

/// The table's details plus, per column name, the type to CAST its edited values to
pub(super) async fn table_details_with_casts(
    client: &mut MsClient,
    schema: &str,
    table: &str,
) -> AppResult<(TableDetails, HashMap<String, String>)> {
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

    // `bt` is the system type behind an alias: `user_type_id` is unique, `system_type_id` is not
    let column_rows = client
        .query(
            "SELECT c.name, t.name, c.max_length, c.precision, c.scale, c.is_nullable,
                    OBJECT_DEFINITION(c.default_object_id),
                    CAST(CASE WHEN EXISTS (
                        SELECT 1 FROM sys.indexes i
                        JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
                        WHERE i.object_id = c.object_id AND i.is_primary_key = 1 AND ic.column_id = c.column_id
                    ) THEN 1 ELSE 0 END AS bit),
                    c.is_identity, c.is_computed, CAST(ep.value AS nvarchar(4000)),
                    t.is_user_defined, bt.name, SCHEMA_NAME(t.schema_id)
             FROM sys.columns c
             JOIN sys.types t ON t.user_type_id = c.user_type_id
             LEFT JOIN sys.types bt ON bt.user_type_id = c.system_type_id AND bt.is_user_defined = 0
             LEFT JOIN sys.extended_properties ep
                    ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
             WHERE c.object_id = @P1
             ORDER BY c.column_id",
            &[&object_id],
        )
        .await?
        .into_first_result()
        .await?;
    let mut columns = Vec::with_capacity(column_rows.len());
    let mut casts = HashMap::with_capacity(column_rows.len());
    for row in &column_rows {
        let name = text(row, 0);
        let column_type = ColumnType {
            name: row.get(1).unwrap_or_default(),
            // Unknown counts as user-defined, the careful side
            is_user_defined: row.get(11).unwrap_or(true),
            base: row.get(12),
            schema: row.get(13),
            max_length: row.get(2).unwrap_or_default(),
            precision: row.get(3).unwrap_or_default(),
            scale: row.get(4).unwrap_or_default(),
        };
        casts.insert(name.clone(), cast_type(&column_type));
        columns.push(ColumnDetail {
            name,
            // Aliases keep their own name here: it is what the Structure view shows
            data_type: full_type(
                column_type.name,
                column_type.max_length,
                column_type.precision,
                column_type.scale,
            ),
            nullable: row.get(5).unwrap_or(true),
            default: opt_text(row, 6),
            is_primary_key: row.get(7).unwrap_or(false),
            is_identity: row.get(8).unwrap_or(false),
            is_generated: row.get(9).unwrap_or(false),
            comment: opt_text(row, 10),
        });
    }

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

    let details = TableDetails {
        schema: schema.to_string(),
        name: table.to_string(),
        kind,
        columns,
        indexes,
        foreign_keys,
        row_estimate,
        size_bytes,
        comment,
    };
    Ok((details, casts))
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
        assert_eq!(full_type("sql_variant", 8016, 0, 0), "sql_variant");
    }

    const HOSTILE: &str = "int); ALTER ROLE db_owner ADD MEMBER x; --";

    #[test]
    fn brackets_type_names_that_are_not_plain_words() {
        assert_eq!(
            full_type(HOSTILE, 4, 10, 0),
            "[int); ALTER ROLE db_owner ADD MEMBER x; --]"
        );
        // A closing bracket cannot end the quoting early
        assert_eq!(full_type("a]; DROP TABLE t; --", 4, 10, 0), "[a]]; DROP TABLE t; --]");
        assert_eq!(full_type("]", 4, 10, 0), "[]]]");
        assert_eq!(full_type("int)", 4, 10, 0), "[int)]");
        assert_eq!(full_type("phone number", 20, 0, 0), "[phone number]");
        assert_eq!(full_type("varchar(max)", -1, 0, 0), "[varchar(max)]");
        assert_eq!(full_type("x'y\"z", 4, 10, 0), "[x'y\"z]");
        assert_eq!(full_type("int\n--", 4, 10, 0), "[int\n--]");
        assert_eq!(full_type("teléfono", 20, 0, 0), "[teléfono]");
        assert_eq!(full_type("", 4, 10, 0), "[]");
        assert_eq!(full_type("PhoneNumber_2", 20, 0, 0), "PhoneNumber_2");
    }

    fn column_type<'a>(name: &'a str, is_user_defined: bool, base: Option<&'a str>) -> ColumnType<'a> {
        ColumnType {
            name,
            is_user_defined,
            base,
            schema: Some("dbo"),
            max_length: 40,
            precision: 18,
            scale: 4,
        }
    }

    #[test]
    fn casts_aliases_to_their_base_type() {
        assert_eq!(cast_type(&column_type(HOSTILE, true, Some("int"))), "int");
        // The column carries the alias's length, precision and scale
        assert_eq!(
            cast_type(&column_type("PhoneNumber", true, Some("nvarchar"))),
            "nvarchar(20)"
        );
        assert_eq!(cast_type(&column_type(HOSTILE, true, Some("decimal"))), "decimal(18,4)");
        // An alias named like a system type is still cast to its real base
        assert_eq!(cast_type(&column_type("varchar", true, Some("datetime"))), "datetime");
        // System types, including system aliases and CLR ones, keep their name
        assert_eq!(
            cast_type(&column_type("nvarchar", false, Some("nvarchar"))),
            "nvarchar(20)"
        );
        assert_eq!(cast_type(&column_type("sysname", false, Some("nvarchar"))), "sysname");
        assert_eq!(cast_type(&column_type("geography", false, None)), "geography");
    }

    #[test]
    fn quotes_user_defined_types_without_a_base() {
        assert_eq!(cast_type(&column_type("Point", true, None)), "[dbo].[Point]");
        assert_eq!(
            cast_type(&column_type(HOSTILE, true, None)),
            "[dbo].[int); ALTER ROLE db_owner ADD MEMBER x; --]"
        );
        let hostile_schema = ColumnType {
            schema: Some("s].[x"),
            ..column_type("a]b", true, None)
        };
        assert_eq!(cast_type(&hostile_schema), "[s]].[x].[a]]b]");
        let no_schema = ColumnType {
            schema: None,
            ..column_type(HOSTILE, true, None)
        };
        assert_eq!(cast_type(&no_schema), "[int); ALTER ROLE db_owner ADD MEMBER x; --]");
    }
}
