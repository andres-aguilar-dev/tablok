use std::time::{Duration, Instant};

use chrono::{FixedOffset, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use futures_util::TryStreamExt;
use tiberius::{AuthMethod, Client, ColumnData, ColumnType, EncryptionLevel, FromSql, QueryItem, Row, ToSql};
use tokio::net::TcpStream;
use tokio_util::compat::{Compat, TokioAsyncWriteCompatExt};

use crate::error::{AppError, AppResult};
use crate::model::*;
use crate::sql::{first_word, quote_ident, split_go_batches, split_statements};

pub type MsClient = Client<Compat<TcpStream>>;

pub async fn connect(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<MsClient> {
    let mut ms = tiberius::Config::new();
    ms.host(&config.host);
    ms.port(config.port);
    ms.database(database);
    ms.application_name("Tablok");
    ms.authentication(AuthMethod::sql_server(&config.username, password));
    // Without `encrypt` the login is still encrypted, like `Encrypt=false` in ADO.NET
    ms.encryption(if config.encrypt {
        EncryptionLevel::Required
    } else {
        EncryptionLevel::Off
    });
    if config.trust_cert {
        ms.trust_cert();
    }
    // Long-running queries are stopped with the stop button, not by a timeout
    ms.command_timeout(None);

    match open(&ms).await {
        // Azure may redirect to another host after login
        Err(AppError::Routing(host, port)) => {
            ms.host(&host);
            ms.port(port);
            open(&ms).await
        }
        other => other,
    }
}

async fn open(config: &tiberius::Config) -> AppResult<MsClient> {
    let tcp = tokio::time::timeout(Duration::from_secs(10), TcpStream::connect(config.get_addr()))
        .await
        .map_err(|_| AppError::Connection("No response from the server (10 s)".into()))??;
    tcp.set_nodelay(true)?;
    match Client::connect(config.clone(), tcp.compat_write()).await {
        Ok(client) => Ok(client),
        Err(tiberius::error::Error::Routing { host, port }) => Err(AppError::Routing(host, port)),
        Err(error) => Err(error.into()),
    }
}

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

pub async fn apply_changes(client: &mut MsClient, schema: &str, table: &str, changes: &[RowChange]) -> AppResult<u64> {
    let details = table_details(client, schema, table).await?;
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
            params.push(cell.value.as_deref().map(|value| cast_input(value, &column.data_type)));
            Ok(format!("{name} = CAST(@P{} AS {})", params.len(), column.data_type))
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

fn category(type_name: &str) -> &'static str {
    let base = type_name.split('(').next().unwrap_or("").trim().to_lowercase();
    match base.as_str() {
        "bit" => "bool",
        "tinyint" | "smallint" | "int" | "bigint" | "decimal" | "numeric" | "money" | "smallmoney" | "float"
        | "real" => "number",
        "date" | "time" | "datetime" | "datetime2" | "smalldatetime" | "datetimeoffset" => "datetime",
        "uniqueidentifier" => "uuid",
        "binary" | "varbinary" | "image" | "timestamp" | "rowversion" => "binary",
        _ => "text",
    }
}

/// Approximate type name when the query could not be described
fn fallback_type_name(column_type: ColumnType) -> String {
    let name = match column_type {
        ColumnType::Bit | ColumnType::Bitn => "bit",
        ColumnType::Int1 => "tinyint",
        ColumnType::Int2 => "smallint",
        ColumnType::Int4 | ColumnType::Intn => "int",
        ColumnType::Int8 => "bigint",
        ColumnType::Float4 => "real",
        ColumnType::Float8 | ColumnType::Floatn => "float",
        ColumnType::Money | ColumnType::Money4 => "money",
        ColumnType::Decimaln | ColumnType::Numericn => "decimal",
        ColumnType::Guid => "uniqueidentifier",
        ColumnType::Datetime | ColumnType::Datetimen => "datetime",
        ColumnType::Datetime4 => "smalldatetime",
        ColumnType::Daten => "date",
        ColumnType::Timen => "time",
        ColumnType::Datetime2 => "datetime2",
        ColumnType::DatetimeOffsetn => "datetimeoffset",
        ColumnType::BigVarBin | ColumnType::BigBinary | ColumnType::Image => "varbinary",
        ColumnType::Xml => "xml",
        _ => "nvarchar",
    };
    name.to_string()
}

fn row_values(row: &Row) -> Vec<Option<String>> {
    row.cells().map(|(_, data)| value_to_string(data)).collect()
}

/// Date with only the fractional digits needed (no trailing zeros) and at most `max_digits` decimals
fn with_fraction(base: String, nanos: u32, max_digits: usize) -> String {
    if nanos == 0 || max_digits == 0 {
        return base;
    }
    let digits = format!("{nanos:09}");
    let digits = digits[..max_digits].trim_end_matches('0');
    if digits.is_empty() {
        base
    } else {
        format!("{base}.{digits}")
    }
}

fn value_to_string(data: &ColumnData<'static>) -> Option<String> {
    match data {
        ColumnData::U8(v) => v.map(|v| v.to_string()),
        ColumnData::I16(v) => v.map(|v| v.to_string()),
        ColumnData::I32(v) => v.map(|v| v.to_string()),
        ColumnData::I64(v) => v.map(|v| v.to_string()),
        ColumnData::F32(v) => v.map(|v| v.to_string()),
        ColumnData::F64(v) => v.map(|v| v.to_string()),
        ColumnData::Bit(v) => v.map(|v| v.to_string()),
        ColumnData::String(v) => v.as_ref().map(|v| v.to_string()),
        ColumnData::Guid(v) => v.map(|v| v.to_string().to_uppercase()),
        ColumnData::Numeric(v) => v.map(|v| v.to_string()),
        ColumnData::Xml(v) => v.as_ref().map(|v| v.to_string()),
        ColumnData::Binary(v) => v.as_ref().map(|bytes| {
            let hex: String = bytes.iter().take(64).map(|b| format!("{b:02X}")).collect();
            if bytes.len() > 64 {
                format!("0x{hex}… ({} bytes)", bytes.len())
            } else {
                format!("0x{hex}")
            }
        }),
        ColumnData::DateTime(_) | ColumnData::SmallDateTime(_) | ColumnData::DateTime2(_) => {
            let max_digits = match data {
                ColumnData::DateTime(_) => 3,
                ColumnData::SmallDateTime(_) => 0,
                _ => 7,
            };
            NaiveDateTime::from_sql(data)
                .ok()
                .flatten()
                .map(|dt| with_fraction(dt.format("%Y-%m-%d %H:%M:%S").to_string(), dt.nanosecond(), max_digits))
        }
        ColumnData::Date(_) => NaiveDate::from_sql(data)
            .ok()
            .flatten()
            .map(|d| d.format("%Y-%m-%d").to_string()),
        ColumnData::Time(_) => NaiveTime::from_sql(data)
            .ok()
            .flatten()
            .map(|t| with_fraction(t.format("%H:%M:%S").to_string(), t.nanosecond(), 7)),
        ColumnData::DateTimeOffset(_) => chrono::DateTime::<FixedOffset>::from_sql(data)
            .ok()
            .flatten()
            .map(|dt| {
                let base = with_fraction(dt.format("%Y-%m-%d %H:%M:%S").to_string(), dt.nanosecond(), 7);
                format!("{base} {}", dt.format("%:z"))
            }),
    }
}

#[cfg(test)]
mod tests {
    use std::borrow::Cow;

    use tiberius::IntoSql;
    use tiberius::numeric::Numeric;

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

    #[test]
    fn categorizes_type_names() {
        assert_eq!(category("bit"), "bool");
        assert_eq!(category("decimal(18,2)"), "number");
        assert_eq!(category("BIGINT"), "number");
        assert_eq!(category("datetime2(7)"), "datetime");
        assert_eq!(category("datetimeoffset(7)"), "datetime");
        assert_eq!(category("uniqueidentifier"), "uuid");
        assert_eq!(category("varbinary(max)"), "binary");
        assert_eq!(category("rowversion"), "binary");
        assert_eq!(category("nvarchar(50)"), "text");
        assert_eq!(category("xml"), "text");
        assert_eq!(category(""), "text");
    }

    #[test]
    fn fallback_type_names_have_the_right_category() {
        assert_eq!(fallback_type_name(ColumnType::Intn), "int");
        assert_eq!(fallback_type_name(ColumnType::Datetime4), "smalldatetime");
        assert_eq!(fallback_type_name(ColumnType::NVarchar), "nvarchar");
        let cases = [
            (ColumnType::Bitn, "bool"),
            (ColumnType::Int8, "number"),
            (ColumnType::Decimaln, "number"),
            (ColumnType::Money4, "number"),
            (ColumnType::Guid, "uuid"),
            (ColumnType::Datetime2, "datetime"),
            (ColumnType::DatetimeOffsetn, "datetime"),
            (ColumnType::Image, "binary"),
            (ColumnType::BigVarChar, "text"),
        ];
        for (column_type, expected) in cases {
            assert_eq!(category(&fallback_type_name(column_type)), expected, "{column_type:?}");
        }
    }

    #[test]
    fn trims_fraction_digits() {
        let base = || "2024-01-02 03:04:05".to_string();
        assert_eq!(with_fraction(base(), 0, 7), "2024-01-02 03:04:05");
        assert_eq!(with_fraction(base(), 120_000_000, 7), "2024-01-02 03:04:05.12");
        assert_eq!(with_fraction(base(), 123_456_789, 3), "2024-01-02 03:04:05.123");
        assert_eq!(with_fraction(base(), 100, 7), "2024-01-02 03:04:05.0000001");
        // Digits beyond the type's precision are dropped, not rounded
        assert_eq!(with_fraction(base(), 999_999_999, 3), "2024-01-02 03:04:05.999");
        assert_eq!(with_fraction(base(), 50, 7), "2024-01-02 03:04:05");
        assert_eq!(with_fraction(base(), 500_000_000, 0), "2024-01-02 03:04:05");
    }

    #[test]
    fn formats_scalar_values() {
        assert_eq!(value_to_string(&ColumnData::I32(Some(-42))), Some("-42".into()));
        assert_eq!(value_to_string(&ColumnData::I32(None)), None);
        assert_eq!(value_to_string(&ColumnData::U8(Some(255))), Some("255".into()));
        assert_eq!(value_to_string(&ColumnData::F64(Some(1.5))), Some("1.5".into()));
        assert_eq!(value_to_string(&ColumnData::Bit(Some(true))), Some("true".into()));
        assert_eq!(
            value_to_string(&ColumnData::String(Some(Cow::Borrowed("hola")))),
            Some("hola".into())
        );
        assert_eq!(value_to_string(&ColumnData::String(None)), None);
        assert_eq!(
            value_to_string(&ColumnData::Numeric(Some(Numeric::new_with_scale(-12345, 2)))),
            Some("-123.45".into())
        );
    }

    #[test]
    fn formats_guids_in_uppercase() {
        let guid = uuid::Uuid::parse_str("6f9619ff-8b86-d011-b42d-00c04fc964ff").unwrap();
        assert_eq!(
            value_to_string(&ColumnData::Guid(Some(guid))),
            Some("6F9619FF-8B86-D011-B42D-00C04FC964FF".into())
        );
    }

    #[test]
    fn formats_binary_as_truncated_hex() {
        let short = ColumnData::Binary(Some(Cow::Owned(vec![0x00, 0xAB, 0x10])));
        assert_eq!(value_to_string(&short), Some("0x00AB10".into()));

        let long = ColumnData::Binary(Some(Cow::Owned(vec![0xFF; 100])));
        assert_eq!(
            value_to_string(&long),
            Some(format!("0x{}… (100 bytes)", "FF".repeat(64)))
        );
        let exact = ColumnData::Binary(Some(Cow::Owned(vec![0x01; 64])));
        assert_eq!(value_to_string(&exact), Some(format!("0x{}", "01".repeat(64))));
    }

    #[test]
    fn formats_dates_and_times() {
        let datetime = NaiveDate::from_ymd_opt(2024, 3, 5)
            .unwrap()
            .and_hms_nano_opt(10, 20, 30, 120_000_000)
            .unwrap();
        assert_eq!(
            value_to_string(&datetime.into_sql()),
            Some("2024-03-05 10:20:30.12".into())
        );

        let date = NaiveDate::from_ymd_opt(1999, 12, 31).unwrap();
        assert_eq!(value_to_string(&date.into_sql()), Some("1999-12-31".into()));

        let time = NaiveTime::from_hms_opt(23, 59, 0).unwrap();
        assert_eq!(value_to_string(&time.into_sql()), Some("23:59:00".into()));

        let offset = FixedOffset::east_opt(-5 * 3600).unwrap();
        let with_offset = chrono::DateTime::<FixedOffset>::from_naive_utc_and_offset(datetime, offset);
        assert_eq!(
            value_to_string(&with_offset.into_sql()),
            Some("2024-03-05 05:20:30.12 -05:00".into())
        );
    }
}
