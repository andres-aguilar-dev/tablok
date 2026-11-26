use std::path::Path;

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::error::{AppError, AppResult};
use crate::model::ExportRequest;

/// Asks where to save and writes the result as a plain .xlsx (header row + records, no styling).
/// Returns the saved path, or `None` if the dialog was cancelled.
pub async fn export_xlsx(app: &AppHandle, request: ExportRequest) -> AppResult<Option<String>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(format!("{}.xlsx", request.file_name))
        .add_filter("Excel", &["xlsx"]);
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

    tauri::async_runtime::spawn_blocking(move || write_xlsx(&request, &path).map(|_| path.display().to_string()))
        .await
        .map_err(|error| AppError::msg(error.to_string()))?
        .map(Some)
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
            match number(value).filter(|_| column.numeric) {
                Some(number) => sheet.write_number(row_number, col as u16, number),
                None => sheet.write_string(row_number, col as u16, value),
            }
            .map_err(xlsx)?;
        }
    }
    sheet.autofit();
    workbook.save(path).map_err(xlsx)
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
    use super::number;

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
}
