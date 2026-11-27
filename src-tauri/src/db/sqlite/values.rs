//! SQLite types: any column can hold any value (the declared type only gives an "affinity"),
//! so cells are formatted by their own storage class and categories come from the declared type.

use rusqlite::types::{Type, Value, ValueRef};

/// Type affinity of a declared type, with SQLite's rules (https://sqlite.org/datatype3.html §3.1)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Affinity {
    Integer,
    Text,
    Blob,
    Real,
    Numeric,
}

pub(super) fn affinity(declared: &str) -> Affinity {
    let upper = declared.to_ascii_uppercase();
    if upper.contains("INT") {
        Affinity::Integer
    } else if ["CHAR", "CLOB", "TEXT"].iter().any(|t| upper.contains(t)) {
        Affinity::Text
    } else if upper.contains("BLOB") || upper.trim().is_empty() {
        Affinity::Blob
    } else if ["REAL", "FLOA", "DOUB"].iter().any(|t| upper.contains(t)) {
        Affinity::Real
    } else {
        Affinity::Numeric
    }
}

/// Category from the declared type, or `None` when it says nothing useful (no type, or an
/// unusual name with NUMERIC affinity like `STRING`): then the values decide
pub(super) fn declared_category(declared: &str) -> Option<&'static str> {
    let upper = declared.to_ascii_uppercase();
    let has = |part: &str| upper.contains(part);
    if has("BOOL") {
        return Some("bool");
    }
    if has("DATE") || has("TIME") {
        return Some("datetime");
    }
    if has("JSON") {
        return Some("json");
    }
    if has("UUID") || has("GUID") {
        return Some("uuid");
    }
    match affinity(&upper) {
        Affinity::Integer | Affinity::Real => Some("number"),
        Affinity::Numeric if has("NUM") || has("DEC") || has("MONEY") => Some("number"),
        Affinity::Text => Some("text"),
        Affinity::Blob if has("BLOB") => Some("binary"),
        _ => None,
    }
}

/// Category from a value's storage class (expressions, or columns without a useful declared type)
pub(super) fn value_category(storage: Option<Type>) -> &'static str {
    match storage {
        Some(Type::Integer | Type::Real) => "number",
        Some(Type::Blob) => "binary",
        _ => "text",
    }
}

/// Storage class name, the type shown for expressions
pub(super) fn storage_name(storage: Option<Type>) -> &'static str {
    match storage {
        Some(Type::Integer) => "INTEGER",
        Some(Type::Real) => "REAL",
        Some(Type::Text) => "TEXT",
        Some(Type::Blob) => "BLOB",
        _ => "",
    }
}

/// Cell text: NULL is `None`, BLOBs as truncated hex (like binary in the other engines), and 0/1
/// in a boolean column as `false`/`true` (the same as the other engines' booleans)
pub(super) fn display_value(value: ValueRef<'_>, is_bool: bool) -> Option<String> {
    match value {
        ValueRef::Null => None,
        ValueRef::Integer(0) if is_bool => Some("false".into()),
        ValueRef::Integer(1) if is_bool => Some("true".into()),
        ValueRef::Integer(n) => Some(n.to_string()),
        ValueRef::Real(n) => Some(n.to_string()),
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => Some(crate::db::binary_preview(bytes)),
    }
}

/// Value bound for an edited cell (sent as text by the grid) in a column of `declared` type.
/// Boolean columns store 1/0. A TEXT column keeps the text; otherwise numeric-looking text is
/// bound as a number, so it also matches values in columns without a declared type (where
/// SQLite doesn't convert `'7'` to `7`).
pub(super) fn bind_value(text: &str, declared: &str) -> Value {
    if declared_category(declared) == Some("bool") {
        match text.trim().to_ascii_lowercase().as_str() {
            "true" | "1" => return Value::Integer(1),
            "false" | "0" => return Value::Integer(0),
            _ => {}
        }
    }
    if affinity(declared) != Affinity::Text {
        if let Ok(integer) = text.parse::<i64>() {
            return Value::Integer(integer);
        }
        if let Ok(real) = text.parse::<f64>()
            && real.is_finite()
            && text.trim() == text
        {
            return Value::Real(real);
        }
    }
    Value::Text(text.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn follows_sqlite_affinity_rules() {
        assert_eq!(affinity("INTEGER"), Affinity::Integer);
        assert_eq!(affinity("bigint"), Affinity::Integer);
        // INT wins over everything (SQLite's own quirk)
        assert_eq!(affinity("POINT"), Affinity::Integer);
        assert_eq!(affinity("VARCHAR(100)"), Affinity::Text);
        assert_eq!(affinity("nvarchar"), Affinity::Text);
        assert_eq!(affinity("CLOB"), Affinity::Text);
        assert_eq!(affinity("BLOB"), Affinity::Blob);
        assert_eq!(affinity(""), Affinity::Blob);
        assert_eq!(affinity("DOUBLE PRECISION"), Affinity::Real);
        assert_eq!(affinity("float"), Affinity::Real);
        assert_eq!(affinity("DECIMAL(10,5)"), Affinity::Numeric);
        assert_eq!(affinity("BOOLEAN"), Affinity::Numeric);
        assert_eq!(affinity("STRING"), Affinity::Numeric);
    }

    #[test]
    fn categorizes_declared_types() {
        assert_eq!(declared_category("BOOLEAN"), Some("bool"));
        assert_eq!(declared_category("DATETIME"), Some("datetime"));
        assert_eq!(declared_category("date"), Some("datetime"));
        assert_eq!(declared_category("TIMESTAMP"), Some("datetime"));
        assert_eq!(declared_category("JSON"), Some("json"));
        assert_eq!(declared_category("UUID"), Some("uuid"));
        assert_eq!(declared_category("INTEGER"), Some("number"));
        assert_eq!(declared_category("REAL"), Some("number"));
        assert_eq!(declared_category("NUMERIC(10,2)"), Some("number"));
        assert_eq!(declared_category("DECIMAL"), Some("number"));
        assert_eq!(declared_category("TEXT"), Some("text"));
        assert_eq!(declared_category("VARCHAR(20)"), Some("text"));
        assert_eq!(declared_category("BLOB"), Some("binary"));
        // No type, or a name that says nothing: the values decide
        assert_eq!(declared_category(""), None);
        assert_eq!(declared_category("STRING"), None);
        assert_eq!(value_category(Some(Type::Real)), "number");
        assert_eq!(value_category(Some(Type::Blob)), "binary");
        assert_eq!(value_category(Some(Type::Text)), "text");
        assert_eq!(value_category(None), "text");
    }

    #[test]
    fn formats_values_by_storage_class() {
        assert_eq!(display_value(ValueRef::Null, false), None);
        assert_eq!(display_value(ValueRef::Integer(-42), false), Some("-42".into()));
        assert_eq!(display_value(ValueRef::Real(1.5), false), Some("1.5".into()));
        assert_eq!(
            display_value(ValueRef::Text("año".as_bytes()), false),
            Some("año".into())
        );
        // Invalid UTF-8 doesn't fail the whole result
        assert_eq!(
            display_value(ValueRef::Text(&[0x61, 0xFF]), false),
            Some("a\u{FFFD}".into())
        );
        assert_eq!(
            display_value(ValueRef::Blob(&[0x00, 0xAB]), false),
            Some("0x00AB".into())
        );
        assert_eq!(
            display_value(ValueRef::Blob(&[0xFF; 100]), false),
            Some(format!("0x{}… (100 bytes)", "FF".repeat(64)))
        );
        // Booleans like the other engines; anything else in a boolean column stays as-is
        assert_eq!(display_value(ValueRef::Integer(1), true), Some("true".into()));
        assert_eq!(display_value(ValueRef::Integer(0), true), Some("false".into()));
        assert_eq!(display_value(ValueRef::Integer(2), true), Some("2".into()));
        assert_eq!(display_value(ValueRef::Text(b"yes"), true), Some("yes".into()));
    }

    #[test]
    fn binds_edited_text_by_column_type() {
        assert_eq!(bind_value("true", "BOOLEAN"), Value::Integer(1));
        assert_eq!(bind_value("False", "bool"), Value::Integer(0));
        assert_eq!(bind_value("maybe", "BOOLEAN"), Value::Text("maybe".into()));
        assert_eq!(bind_value("7", ""), Value::Integer(7));
        assert_eq!(bind_value("2.5", "REAL"), Value::Real(2.5));
        assert_eq!(bind_value("007", "TEXT"), Value::Text("007".into()));
        assert_eq!(bind_value("12", "VARCHAR(10)"), Value::Text("12".into()));
        assert_eq!(bind_value("abc", "INTEGER"), Value::Text("abc".into()));
        assert_eq!(bind_value("2024-01-02", "DATE"), Value::Text("2024-01-02".into()));
        // Not numbers in disguise
        assert_eq!(bind_value("inf", ""), Value::Text("inf".into()));
        assert_eq!(bind_value(" 1.5", ""), Value::Text(" 1.5".into()));
    }
}
