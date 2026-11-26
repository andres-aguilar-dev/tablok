use chrono::{FixedOffset, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use tiberius::{ColumnData, ColumnType, FromSql, Row};

pub(super) fn category(type_name: &str) -> &'static str {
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
pub(super) fn fallback_type_name(column_type: ColumnType) -> String {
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

pub(super) fn row_values(row: &Row) -> Vec<Option<String>> {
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
