use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::AsyncMessage;
use tokio_postgres::config::SslMode as PgSslMode;

use super::{PgCancel, PgConn};
use crate::error::AppResult;
use crate::model::*;

pub async fn connect(config: &ConnectionConfig, password: &str, database: &str) -> AppResult<(PgConn, PgCancel)> {
    let mut pg = tokio_postgres::Config::new();
    pg.host(&config.host)
        .port(config.port)
        .user(&config.username)
        .password(password)
        .dbname(database)
        .application_name("Tablok")
        .connect_timeout(Duration::from_secs(10))
        .ssl_mode(match config.ssl_mode {
            SslMode::Disable => PgSslMode::Disable,
            SslMode::Prefer => PgSslMode::Prefer,
            SslMode::Require => PgSslMode::Require,
        });

    // Same as libpq with sslmode=require: encryption without validating the certificate
    let tls = native_tls::TlsConnector::builder()
        .danger_accept_invalid_certs(true)
        .danger_accept_invalid_hostnames(true)
        .build()?;
    let tls = MakeTlsConnector::new(tls);

    let (client, mut connection) = pg.connect(tls.clone()).await?;
    let notices = Arc::new(Mutex::new(Vec::new()));
    let sink = notices.clone();
    tokio::spawn(async move {
        let mut messages = futures_util::stream::poll_fn(move |cx| connection.poll_message(cx));
        while let Some(message) = messages.next().await {
            match message {
                Ok(AsyncMessage::Notice(notice)) => {
                    sink.lock()
                        .unwrap()
                        .push(format!("{}: {}", notice.severity(), notice.message()));
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
    });

    // The frontend quotes literals by doubling `'` (see `filters.ts`), which is only safe when a
    // backslash is an ordinary character: don't depend on the server, database or role default.
    // After the task above, which is what drives the connection.
    client.batch_execute("SET standard_conforming_strings = on").await?;

    let cancel = PgCancel {
        token: client.cancel_token(),
        tls,
    };
    Ok((PgConn { client, notices }, cancel))
}
