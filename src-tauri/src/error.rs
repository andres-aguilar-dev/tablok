use serde::{Serialize, Serializer};

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    /// La conexión no tiene contraseña guardada: el frontend la pide y reintenta
    #[error("PASSWORD_REQUIRED")]
    PasswordRequired,
    /// La conexión con el servidor se cayó: la sesión se descarta y se reconecta en el próximo intento
    #[error("{0}")]
    Connection(String),
    #[error("Consulta cancelada")]
    Cancelled,
    /// SQL Server pidió reconectar a otro host (Azure)
    #[error("Redirección a {0}:{1}")]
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
            // Sin error del servidor: problema de red, TLS o la conexión se cerró
            return AppError::Connection(error.to_string());
        };
        if db.code() == &tokio_postgres::error::SqlState::QUERY_CANCELED {
            return AppError::Cancelled;
        }
        let mut message = db.message().to_string();
        if let Some(detail) = db.detail() {
            message.push_str(&format!("\nDetalle: {detail}"));
        }
        if let Some(hint) = db.hint() {
            message.push_str(&format!("\nSugerencia: {hint}"));
        }
        if let Some(where_) = db.where_() {
            message.push_str(&format!("\nContexto: {where_}"));
        }
        AppError::Message(format!("{message}\nCódigo: {}", db.code().code()))
    }
}

impl From<tiberius::error::Error> for AppError {
    fn from(error: tiberius::error::Error) -> Self {
        use tiberius::error::Error;
        match error {
            Error::Server(token) => {
                AppError::Message(format!("{}\nCódigo: {} (línea {})", token.message(), token.code(), token.line()))
            }
            Error::Io { .. } | Error::Tls(_) | Error::Routing { .. } => AppError::Connection(error.to_string()),
            other => AppError::Message(other.to_string()),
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
        AppError::Message(format!("Llavero: {error}"))
    }
}

impl From<serde_json::Error> for AppError {
    fn from(error: serde_json::Error) -> Self {
        AppError::Message(error.to_string())
    }
}
