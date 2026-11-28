use std::collections::HashSet;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

use serde::Serializer as _;
use serde::ser::{SerializeMap, SerializeSeq};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};
use crate::model::{ExportFormat, ExportRequest};

/// Asks where to save and writes the result in the requested format (header row / keys + records,
/// no styling). Returns the saved path, or `None` if the dialog was cancelled.
pub async fn export_result(app: &AppHandle, request: ExportRequest) -> AppResult<Option<String>> {
    let format = request.format;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(format!("{}.{}", request.file_name, format.extension()))
        .add_filter(format.label(), &[format.extension()]);
    if let Ok(downloads) = app.path().download_dir() {
        dialog = dialog.set_directory(downloads);
    }
    dialog.save_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| AppError::msg(error.to_string()))?;

    tauri::async_runtime::spawn_blocking(move || {
        match format {
            ExportFormat::Xlsx => write_xlsx(&request, &path),
            ExportFormat::Csv => write_file(&path, |out| write_csv(&request, out)),
            ExportFormat::Json => write_file(&path, |out| write_json(&request, out)),
        }
        .map(|_| path.display().to_string())
    })
    .await
    .map_err(|error| AppError::msg(error.to_string()))?
    .map(Some)
}

/// Asks where to save and writes `sql` as a .sql file (UTF-8, ending in a newline). Returns the
/// saved path, or `None` if the dialog was cancelled.
pub async fn export_sql(app: &AppHandle, file_name: &str, sql: String) -> AppResult<Option<String>> {
    save_text(app, file_name, "sql", "SQL", sql_file(&sql)).await
}

/// Asks where to save and writes `svg` as a .svg file, as is. Returns the saved path, or `None` if
/// the dialog was cancelled.
pub async fn export_svg(app: &AppHandle, file_name: &str, svg: String) -> AppResult<Option<String>> {
    save_text(app, file_name, "svg", "SVG", svg).await
}

/// Asks where to save `<file_name>.<extension>` (starting in the Documents folder) and writes
/// `contents` there. Returns the saved path, or `None` if the dialog was cancelled.
async fn save_text(
    app: &AppHandle,
    file_name: &str,
    extension: &str,
    filter_label: &str,
    contents: String,
) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(format!("{file_name}.{extension}"))
        .add_filter(filter_label, &[extension]);
    if let Ok(documents) = app.path().document_dir() {
        dialog = dialog.set_directory(documents);
    }
    dialog.save_file(move |path| {
        let _ = tx.send(path);
    });
    let Some(path) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|error| AppError::msg(error.to_string()))?;
    tauri::async_runtime::spawn_blocking(move || {
        write_file(&path, |out| out.write_all(contents.as_bytes())).map(|_| path.display().to_string())
    })
    .await
    .map_err(|error| AppError::msg(error.to_string()))?
    .map(Some)
}

/// Contents of a .sql file: the SQL as is, ending in a newline
fn sql_file(sql: &str) -> String {
    format!("{}\n", sql.trim_end())
}

fn write_file(path: &Path, write: impl FnOnce(&mut BufWriter<File>) -> std::io::Result<()>) -> AppResult<()> {
    let failed = |error: std::io::Error| AppError::msg(format!("Could not write the file: {error}"));
    let mut out = BufWriter::new(File::create(path).map_err(failed)?);
    write(&mut out).map_err(failed)?;
    out.flush().map_err(failed)
}

fn write_xlsx(request: &ExportRequest, path: &Path) -> AppResult<()> {
    let xlsx = |error: rust_xlsxwriter::XlsxError| AppError::msg(format!("Could not create the Excel file: {error}"));
    let mut workbook = rust_xlsxwriter::Workbook::new();
    let sheet = workbook.add_worksheet();
    for (col, column) in request.columns.iter().enumerate() {
        sheet.write_string(0, col as u16, &column.name).map_err(xlsx)?;
    }
    for (index, row) in request.rows.iter().enumerate() {
        let row_number = index as u32 + 1;
        for (col, (cell, column)) in row.iter().zip(&request.columns).enumerate() {
            let Some(value) = cell else { continue };
            match number(value).filter(|_| column.is_numeric()) {
                Some(number) => sheet.write_number(row_number, col as u16, number),
                None => sheet.write_string(row_number, col as u16, value),
            }
            .map_err(xlsx)?;
        }
    }
    sheet.autofit();
    workbook.save(path).map_err(xlsx)
}

/// RFC 4180 CSV: comma separator, CRLF line endings, a header row, and NULL as an empty field.
///
/// The file starts with a UTF-8 byte order mark: without it Excel (the most common consumer)
/// reads the file in the system's legacy code page and garbles accents and other non-ASCII text.
/// Other tools (pandas, LibreOffice, most CSV libraries) skip the BOM.
///
/// Header names and cells both come from the database, so both go through [`csv_field`], which
/// neutralizes the values a spreadsheet would run as a formula.
fn write_csv(request: &ExportRequest, out: &mut impl Write) -> std::io::Result<()> {
    out.write_all("\u{feff}".as_bytes())?;
    let header = request.columns.iter().map(|column| Some(column.name.as_str()));
    write_csv_record(out, header)?;
    for row in &request.rows {
        write_csv_record(out, row.iter().map(Option::as_deref))?;
    }
    Ok(())
}

fn write_csv_record<'a>(out: &mut impl Write, fields: impl Iterator<Item = Option<&'a str>>) -> std::io::Result<()> {
    for (index, field) in fields.enumerate() {
        if index > 0 {
            out.write_all(b",")?;
        }
        out.write_all(csv_field(field).as_bytes())?;
    }
    out.write_all(b"\r\n")
}

/// A NULL is an empty field; an empty string is quoted (`""`) so the two can still be told apart.
/// Fields with a comma, a quote or a line break are quoted, doubling their inner quotes.
///
/// Values a spreadsheet would run as a formula get a leading `'` first (OWASP CSV injection), so
/// they open as text in Excel, LibreOffice and Sheets.
fn csv_field(value: Option<&str>) -> String {
    let Some(value) = value else {
        return String::new();
    };
    if value.is_empty() {
        return "\"\"".into();
    }
    let mut field = String::with_capacity(value.len() + 3);
    if is_formula(value) {
        field.push('\'');
    }
    field.push_str(value);
    if field.contains([',', '"', '\r', '\n']) {
        field = format!("\"{}\"", field.replace('"', "\"\""));
    }
    field
}

/// Whether a spreadsheet would evaluate the value: it starts with `=`, `+`, `-`, `@`, a tab or a
/// carriage return, and it is not a plain number.
///
/// The exception looks at the value itself and not at the column category, which comes from the
/// frontend: `-12.5` or `+1e5` is harmless whatever the column, and `-1+1` is a formula even in a
/// numeric one.
fn is_formula(value: &str) -> bool {
    value.starts_with(['=', '+', '-', '@', '\t', '\r']) && !is_plain_number(value)
}

/// A decimal literal such as `-3`, `+7.50` or `-1e5`, of any length (unlike [`number`], which
/// rejects what does not fit in a double). The character check leaves out the `inf` / `nan`
/// spellings that `f64` also parses.
fn is_plain_number(value: &str) -> bool {
    value
        .bytes()
        .all(|byte| byte.is_ascii_digit() || matches!(byte, b'+' | b'-' | b'.' | b'e' | b'E'))
        && value.parse::<f64>().is_ok()
}

/// Pretty-printed JSON array with one object per row, keyed by column name (in column order).
/// NULL is `null`; numeric and bool columns are written as JSON numbers and booleans when the value
/// allows it, everything else stays a string as shown in the grid.
fn write_json(request: &ExportRequest, out: &mut impl Write) -> std::io::Result<()> {
    let keys = unique_keys(request.columns.iter().map(|column| column.name.as_str()));
    let mut serializer = serde_json::Serializer::pretty(out);
    let mut rows = serializer.serialize_seq(Some(request.rows.len()))?;
    for row in &request.rows {
        rows.serialize_element(&JsonRow {
            request,
            keys: &keys,
            row,
        })?;
    }
    SerializeSeq::end(rows)?;
    Ok(())
}

struct JsonRow<'a> {
    request: &'a ExportRequest,
    keys: &'a [String],
    row: &'a [Option<String>],
}

impl serde::Serialize for JsonRow<'_> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.keys.len()))?;
        for ((key, column), cell) in self.keys.iter().zip(&self.request.columns).zip(self.row) {
            let value = match cell.as_deref() {
                None => serde_json::Value::Null,
                Some(value) if column.is_numeric() => json_number(value).unwrap_or_else(|| value.into()),
                Some(value) if column.is_bool() => json_bool(value).unwrap_or_else(|| value.into()),
                Some(value) => value.into(),
            };
            map.serialize_entry(key, &value)?;
        }
        map.end()
    }
}

/// Object keys for the columns: repeated names (`SELECT a.id, b.id`) get `_2`, `_3`… suffixes,
/// skipping any suffixed name that is already a column
fn unique_keys<'a>(names: impl Iterator<Item = &'a str> + Clone) -> Vec<String> {
    let mut taken: HashSet<String> = names.clone().map(str::to_string).collect();
    let mut seen = HashSet::new();
    names
        .map(|name| {
            if seen.insert(name) {
                return name.to_string();
            }
            let key = (2..)
                .map(|n| format!("{name}_{n}"))
                .find(|key| !taken.contains(key))
                .expect("an unused suffix exists");
            taken.insert(key.clone());
            key
        })
        .collect()
}

/// Same rule as Excel: only when it fits in a double without losing digits (integers stay integers)
fn json_number(value: &str) -> Option<serde_json::Value> {
    let float = number(value)?;
    match value.parse::<i64>() {
        Ok(integer) => Some(integer.into()),
        Err(_) => serde_json::Number::from_f64(float).map(serde_json::Value::Number),
    }
}

/// Both drivers format booleans as `true` / `false`
fn json_bool(value: &str) -> Option<serde_json::Value> {
    match value {
        "true" => Some(true.into()),
        "false" => Some(false.into()),
        _ => None,
    }
}

/// Only as a number if Excel can store it without losing digits (max. 15 significant); otherwise it stays as text
fn number(value: &str) -> Option<f64> {
    let digits = value
        .trim_start_matches(['-', '+'])
        .trim_start_matches(['0', '.'])
        .chars()
        .filter(char::is_ascii_digit)
        .count();
    if digits > 15 {
        return None;
    }
    value.parse::<f64>().ok().filter(|n| n.is_finite())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::model::ExportColumn;

    fn request(columns: &[(&str, &str)], rows: Vec<Vec<Option<&str>>>) -> ExportRequest {
        ExportRequest {
            format: ExportFormat::Csv,
            file_name: "result".into(),
            columns: columns
                .iter()
                .map(|(name, category)| ExportColumn {
                    name: (*name).into(),
                    category: (*category).into(),
                })
                .collect(),
            rows: rows
                .into_iter()
                .map(|row| row.into_iter().map(|cell| cell.map(str::to_string)).collect())
                .collect(),
        }
    }

    fn csv(request: &ExportRequest) -> String {
        let mut out = Vec::new();
        write_csv(request, &mut out).unwrap();
        String::from_utf8(out).unwrap()
    }

    fn json(request: &ExportRequest) -> (String, serde_json::Value) {
        let mut out = Vec::new();
        write_json(request, &mut out).unwrap();
        let text = String::from_utf8(out).unwrap();
        let value = serde_json::from_str(&text).unwrap();
        (text, value)
    }

    #[test]
    fn exports_plain_numbers_as_numbers() {
        assert_eq!(number("42"), Some(42.0));
        assert_eq!(number("-3.25"), Some(-3.25));
        assert_eq!(number("+7"), Some(7.0));
        assert_eq!(number("1e3"), Some(1000.0));
        assert_eq!(number("0.000001"), Some(0.000001));
    }

    #[test]
    fn keeps_values_that_would_lose_digits_as_text() {
        // 15 significant digits fit in a double; 16 may not
        assert_eq!(number("123456789012345"), Some(123456789012345.0));
        assert_eq!(number("1234567890123456"), None);
        assert_eq!(number("-1234567890.123456"), None);
        // Leading zeros are not significant
        assert_eq!(number("0.00012345678901234"), Some(0.00012345678901234));
    }

    #[test]
    fn keeps_non_numbers_as_text() {
        for value in ["", "abc", "1,5", "$10", " 1", "NaN", "inf", "-infinity", "12-3"] {
            assert_eq!(number(value), None, "{value:?}");
        }
    }

    #[test]
    fn csv_quotes_only_the_fields_that_need_it() {
        assert_eq!(csv_field(Some("plain")), "plain");
        assert_eq!(csv_field(Some("a,b")), "\"a,b\"");
        assert_eq!(csv_field(Some("say \"hi\"")), "\"say \"\"hi\"\"\"");
        assert_eq!(csv_field(Some("two\nlines")), "\"two\nlines\"");
        assert_eq!(csv_field(Some("cr\ronly")), "\"cr\ronly\"");
        assert_eq!(csv_field(Some("  spaced  ")), "  spaced  ");
        assert_eq!(csv_field(Some("")), "\"\"");
        assert_eq!(csv_field(None), "");
    }

    #[test]
    fn csv_neutralizes_values_that_start_a_formula() {
        assert_eq!(csv_field(Some("=1+1")), "'=1+1");
        assert_eq!(csv_field(Some("@x")), "'@x");
        assert_eq!(csv_field(Some("+x")), "'+x");
        assert_eq!(csv_field(Some("-x")), "'-x");
        assert_eq!(csv_field(Some("\tx")), "'\tx");
        // The prefix goes inside the quotes when the field also needs quoting
        assert_eq!(csv_field(Some("\rx")), "\"'\rx\"");
        assert_eq!(csv_field(Some("=a,b")), "\"'=a,b\"");
        assert_eq!(
            csv_field(Some("=HYPERLINK(\"http://evil\",\"x\")")),
            "\"'=HYPERLINK(\"\"http://evil\"\",\"\"x\"\")\""
        );
        // Signed, but not a number
        for value in [
            "-1+1",
            "+1-1",
            "-",
            "+",
            "-.",
            "-e5",
            "-1e",
            "--1",
            "-inf",
            "+NaN",
            "-Infinity",
            "-1 ",
        ] {
            assert_eq!(csv_field(Some(value)), format!("'{value}"), "{value:?}");
        }
        // Only the first character matters
        for value in ["a=b", "1+1", "user@example.com", " =1+1", "a\tb"] {
            assert_eq!(csv_field(Some(value)), value, "{value:?}");
        }
    }

    #[test]
    fn csv_leaves_signed_numbers_alone() {
        for value in ["-3", "-12.5", "+1e5", "-1E-5", "-.5", "+7.", "-1234567890123456", "-0"] {
            assert_eq!(csv_field(Some(value)), value, "{value:?}");
        }
        // Longer than a double can hold, still a number
        let huge = format!("-{}", "9".repeat(400));
        assert_eq!(csv_field(Some(&huge)), huge);
    }

    #[test]
    fn csv_neutralizes_headers_and_cells_whatever_the_column() {
        let request = request(
            &[("=cmd|' /C calc'!A0", "text"), ("@n", "number"), ("=a,b", "number")],
            vec![
                vec![Some("=1+1"), Some("-12.5"), Some("-3")],
                vec![Some("-5"), Some("-1+1"), Some("+cmd|' /C calc'!A0")],
                vec![None, Some("+1e5"), Some("-1234567890123456")],
            ],
        );
        assert_eq!(
            csv(&request),
            "\u{feff}'=cmd|' /C calc'!A0,'@n,\"'=a,b\"\r\n\
             '=1+1,-12.5,-3\r\n\
             -5,'-1+1,'+cmd|' /C calc'!A0\r\n\
             ,+1e5,-1234567890123456\r\n"
        );
    }

    #[test]
    fn csv_has_a_bom_a_header_and_crlf_lines() {
        let request = request(
            &[("id", "number"), ("name, full", "text"), ("note", "text")],
            vec![
                vec![Some("1"), Some("José"), None],
                vec![Some("2"), Some("O\"Brien"), Some("line1\r\nline2")],
            ],
        );
        assert_eq!(
            csv(&request),
            "\u{feff}id,\"name, full\",note\r\n1,José,\r\n2,\"O\"\"Brien\",\"line1\r\nline2\"\r\n"
        );
    }

    #[test]
    fn csv_without_rows_is_just_the_header() {
        assert_eq!(
            csv(&request(&[("a", "text"), ("b", "text")], vec![])),
            "\u{feff}a,b\r\n"
        );
    }

    #[test]
    fn json_types_numbers_and_booleans_by_column() {
        let request = request(
            &[
                ("id", "number"),
                ("price", "number"),
                ("big", "number"),
                ("active", "bool"),
                ("code", "text"),
            ],
            vec![
                vec![
                    Some("42"),
                    Some("9.50"),
                    Some("1234567890123456"),
                    Some("true"),
                    Some("007"),
                ],
                vec![Some("-1"), Some("1e3"), Some("NaN"), Some("false"), None],
                vec![None, None, None, Some("maybe"), Some("x")],
            ],
        );
        let (text, value) = json(&request);
        assert_eq!(
            value,
            json!([
                { "id": 42, "price": 9.5, "big": "1234567890123456", "active": true, "code": "007" },
                { "id": -1, "price": 1000.0, "big": "NaN", "active": false, "code": null },
                { "id": null, "price": null, "big": null, "active": "maybe", "code": "x" },
            ])
        );
        // Integers stay integers, and keys keep the column order (not alphabetical)
        assert!(text.contains("\"id\": 42,"));
        let positions: Vec<usize> = ["\"id\"", "\"price\"", "\"big\"", "\"active\"", "\"code\""]
            .iter()
            .map(|key| text.find(key).unwrap())
            .collect();
        assert!(positions.windows(2).all(|pair| pair[0] < pair[1]), "{text}");
        // Pretty-printed
        assert!(text.starts_with("[\n  {\n    \"id\": 42,"));
    }

    #[test]
    fn json_suffixes_repeated_column_names() {
        let request = request(
            &[("id", "number"), ("id", "number"), ("id_2", "text"), ("id", "text")],
            vec![vec![Some("1"), Some("2"), Some("x"), Some("y")]],
        );
        let (text, value) = json(&request);
        assert_eq!(value, json!([{ "id": 1, "id_3": 2, "id_2": "x", "id_4": "y" }]));
        assert!(text.find("\"id_3\"").unwrap() < text.find("\"id_2\"").unwrap());
    }

    #[test]
    fn json_without_rows_is_an_empty_array() {
        let (text, value) = json(&request(&[("a", "text")], vec![]));
        assert_eq!(value, json!([]));
        assert_eq!(text, "[]");
    }

    #[test]
    fn sql_files_end_in_one_newline() {
        assert_eq!(sql_file("SELECT 1;\n\n  "), "SELECT 1;\n");
        assert_eq!(sql_file("  SELECT 1\nFROM t"), "  SELECT 1\nFROM t\n");
    }

    #[test]
    fn unique_keys_leave_distinct_names_alone() {
        assert_eq!(unique_keys(["a", "b", "A"].into_iter()), ["a", "b", "A"]);
        assert_eq!(unique_keys(["a", "a", "a_2"].into_iter()), ["a", "a_3", "a_2"]);
    }
}
