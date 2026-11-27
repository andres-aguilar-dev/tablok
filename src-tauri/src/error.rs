use serde::{Serialize, Serializer};

use crate::i18n::tr;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// The connection has no saved password: the frontend prompts for it and retries
    #[error("PASSWORD_REQUIRED")]
    PasswordRequired,
    /// The connection to the server dropped: the session is discarded and reconnects on the next attempt
    #[error("{0}")]
    Connection(String),
    #[error("Query cancelled")]
    Cancelled,
    /// SQL Server asked to reconnect to another host (Azure)
    #[error("Redirected to {0}:{1}")]
    Routing(String, u16),
    #[error("{0}")]
    Message(String),
}

impl AppError {
    pub fn msg(message: impl Into<String>) -> Self {
        AppError::Message(message.into())
    }
}

impl Serialize for AppError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

impl From<tokio_postgres::Error> for AppError {
    fn from(error: tokio_postgres::Error) -> Self {
        let Some(db) = error.as_db_error() else {
            // Not a server error: a network or TLS problem, or the connection was closed.
            // tokio-postgres only prints a generic summary, so append the underlying causes
            return AppError::Connection(with_tls_hint(with_causes(&error)));
        };
        if db.code() == &tokio_postgres::error::SqlState::QUERY_CANCELED {
            return AppError::Cancelled;
        }
        let mut message = db.message().to_string();
        if let Some(detail) = db.detail() {
            message.push_str(&format!("\nDetail: {detail}"));
        }
        if let Some(hint) = db.hint() {
            message.push_str(&format!("\nHint: {hint}"));
        }
        if let Some(where_) = db.where_() {
            message.push_str(&format!("\nContext: {where_}"));
        }
        AppError::Message(format!("{message}\nCode: {}", db.code().code()))
    }
}

/// The error's message followed by each underlying cause, e.g.
/// "error connecting to server: Connection refused (os error 61)"
fn with_causes(error: &dyn std::error::Error) -> String {
    let mut message = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !message.contains(&text) {
            message.push_str(": ");
            message.push_str(&text);
        }
        source = cause.source();
    }
    message
}

/// Adds what to change in the connection when Postgres fails to negotiate TLS (the texts are
/// tokio-postgres's own: the certificate errors under them depend on the system)
fn with_tls_hint(message: String) -> String {
    let hint = if message.contains("server does not support TLS") {
        tr(
            "The server has no TLS: for a local server, set SSL to \"Disable\" in the connection.",
            "El servidor no tiene TLS: si es un servidor local, pon SSL en «Desactivado» en la conexión.",
        )
    } else if message.contains("TLS handshake") {
        tr(
            "If the server uses a self-signed or private certificate, choose its CA certificate file in the \
             connection, or use the SSL mode \"Require\" to encrypt without verifying it. If only the host name \
             doesn't match the certificate, use \"Verify CA\".",
            "Si el servidor usa un certificado autofirmado o privado, elige el archivo de su certificado CA en la \
             conexión, o usa el modo SSL «Obligatorio» para cifrar sin verificarlo. Si solo el nombre del host no \
             coincide con el certificado, usa «Verificar CA».",
        )
    } else {
        return message;
    };
    format!("{message}\n{hint}")
}

impl From<tiberius::error::Error> for AppError {
    fn from(error: tiberius::error::Error) -> Self {
        use tiberius::error::Error;
        match error {
            Error::Server(token) => AppError::Message(format!(
                "{}\nCode: {} (line {})",
                token.message(),
                token.code(),
                token.line()
            )),
            // Certificates are validated unless the connection says otherwise
            Error::Tls(_) => AppError::Connection(format!(
                "{error}\n{}",
                tr(
                    "If the server uses a self-signed certificate, turn on \"Trust server certificate\" in the \
                     connection.",
                    "Si el servidor usa un certificado autofirmado, activa «Confiar en el certificado del servidor» \
                     en la conexión.",
                )
            )),
            Error::Io { .. } | Error::Routing { .. } => AppError::Connection(error.to_string()),
            other => AppError::Message(other.to_string()),
        }
    }
}

impl From<rusqlite::Error> for AppError {
    fn from(error: rusqlite::Error) -> Self {
        use rusqlite::ErrorCode;
        let rusqlite::Error::SqliteFailure(failure, message) = &error else {
            return AppError::Message(error.to_string());
        };
        let text = message
            .clone()
            .unwrap_or_else(|| rusqlite::ffi::code_to_str(failure.extended_code).to_string());
        match failure.code {
            ErrorCode::OperationInterrupted => AppError::Cancelled,
            // The file went away or can't be read: reopen it on the next attempt
            ErrorCode::CannotOpen | ErrorCode::SystemIoFailure | ErrorCode::NotADatabase => AppError::Connection(text),
            _ => AppError::Message(format!("{text}\nCode: {}", failure.extended_code)),
        }
    }
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        AppError::Connection(error.to_string())
    }
}

impl From<native_tls::Error> for AppError {
    fn from(error: native_tls::Error) -> Self {
        AppError::Connection(format!("TLS: {error}"))
    }
}

impl From<keyring_core::Error> for AppError {
    fn from(error: keyring_core::Error) -> Self {
        AppError::Message(format!("{}: {error}", crate::config::PASSWORD_STORE))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(error: serde_json::Error) -> Self {
        AppError::Message(error.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_to_the_message_the_frontend_shows() {
        // `api.ts` compares against this exact string to open the password prompt
        assert_eq!(
            serde_json::to_value(AppError::PasswordRequired).unwrap(),
            "PASSWORD_REQUIRED"
        );
        assert_eq!(serde_json::to_value(AppError::Cancelled).unwrap(), "Query cancelled");
        assert_eq!(
            serde_json::to_value(AppError::Routing("host".into(), 1433)).unwrap(),
            "Redirected to host:1433"
        );
        assert_eq!(serde_json::to_value(AppError::msg("boom")).unwrap(), "boom");
    }

    #[test]
    fn io_errors_are_connection_errors() {
        // Connection errors make the session reconnect on the next attempt
        let error = AppError::from(std::io::Error::new(std::io::ErrorKind::ConnectionReset, "reset"));
        assert!(matches!(error, AppError::Connection(message) if message == "reset"));
    }

    #[tokio::test]
    async fn postgres_connection_errors_include_the_cause() {
        // Port 1 is never a Postgres server: the connection is refused
        let Err(error) =
            tokio_postgres::connect("host=127.0.0.1 port=1 user=x connect_timeout=2", tokio_postgres::NoTls).await
        else {
            panic!("expected the connection to fail");
        };
        let AppError::Connection(message) = AppError::from(error) else {
            panic!("expected a connection error");
        };
        assert!(message.starts_with("error connecting to server: "), "{message}");
        assert!(message.len() > "error connecting to server: ".len(), "{message}");
    }

    #[test]
    fn tls_failures_say_what_to_change() {
        // The language is global (another test switches it), so only the shape is checked
        let no_tls = with_tls_hint("error performing TLS handshake: server does not support TLS".into());
        let (first, hint) = no_tls.split_once('\n').unwrap();
        assert_eq!(first, "error performing TLS handshake: server does not support TLS");
        assert!(hint.contains("SSL") && (hint.contains("Disable") || hint.contains("Desactivado")));

        let untrusted = with_tls_hint("error performing TLS handshake: certificate verify failed".into());
        let (_, hint) = untrusted.split_once('\n').unwrap();
        assert!(hint.contains("CA") && !hint.contains("Disable") && !hint.contains("Desactivado"));

        // Anything else is left as it is
        let refused = "error connecting to server: Connection refused (os error 61)";
        assert_eq!(with_tls_hint(refused.into()), refused);

        let AppError::Connection(message) = AppError::from(tiberius::error::Error::Tls("bad certificate".into()))
        else {
            panic!("expected a connection error");
        };
        assert!(message.contains("bad certificate\n"), "{message}");
    }

    #[test]
    fn json_errors_are_plain_messages() {
        let error = AppError::from(serde_json::from_str::<u8>("nope").unwrap_err());
        assert!(matches!(error, AppError::Message(_)));
    }

    #[test]
    fn maps_sqlite_errors() {
        let failure = |code: i32, message: Option<&str>| {
            AppError::from(rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(code),
                message.map(str::to_string),
            ))
        };
        assert!(matches!(
            failure(rusqlite::ffi::SQLITE_INTERRUPT, None),
            AppError::Cancelled
        ));
        assert!(matches!(
            failure(rusqlite::ffi::SQLITE_NOTADB, Some("file is not a database")),
            AppError::Connection(message) if message == "file is not a database"
        ));
        assert_eq!(
            failure(
                rusqlite::ffi::SQLITE_CONSTRAINT_UNIQUE,
                Some("UNIQUE constraint failed: t.a")
            )
            .to_string(),
            "UNIQUE constraint failed: t.a\nCode: 2067"
        );
        assert!(matches!(
            AppError::from(rusqlite::Error::QueryReturnedNoRows),
            AppError::Message(_)
        ));
    }
}
