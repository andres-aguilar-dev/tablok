use tokio_postgres::types::Type;

pub(super) fn category(ty: &Type) -> &'static str {
    match *ty {
        Type::BOOL => "bool",
        Type::INT2
        | Type::INT4
        | Type::INT8
        | Type::FLOAT4
        | Type::FLOAT8
        | Type::NUMERIC
        | Type::MONEY
        | Type::OID => "number",
        Type::DATE | Type::TIME | Type::TIMETZ | Type::TIMESTAMP | Type::TIMESTAMPTZ | Type::INTERVAL => "datetime",
        Type::JSON | Type::JSONB => "json",
        Type::UUID => "uuid",
        Type::BYTEA => "binary",
        _ => "text",
    }
}

/// In text mode Postgres sends booleans as `t`/`f`
pub(super) fn display_value(value: &str, is_bool: bool) -> String {
    match (is_bool, value) {
        (true, "t") => "true".to_string(),
        (true, "f") => "false".to_string(),
        _ => value.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn categorizes_types() {
        assert_eq!(category(&Type::BOOL), "bool");
        for ty in [Type::INT2, Type::INT8, Type::NUMERIC, Type::FLOAT8, Type::MONEY] {
            assert_eq!(category(&ty), "number", "{ty}");
        }
        for ty in [Type::DATE, Type::TIMESTAMPTZ, Type::INTERVAL] {
            assert_eq!(category(&ty), "datetime", "{ty}");
        }
        assert_eq!(category(&Type::JSONB), "json");
        assert_eq!(category(&Type::UUID), "uuid");
        assert_eq!(category(&Type::BYTEA), "binary");
        for ty in [Type::TEXT, Type::VARCHAR, Type::INT4_ARRAY, Type::INET] {
            assert_eq!(category(&ty), "text", "{ty}");
        }
    }

    #[test]
    fn shows_text_mode_booleans_as_words() {
        assert_eq!(display_value("t", true), "true");
        assert_eq!(display_value("f", true), "false");
        // Only boolean columns: a text column holding "t" stays as-is
        assert_eq!(display_value("t", false), "t");
        assert_eq!(display_value("{t,f}", true), "{t,f}");
    }
}
