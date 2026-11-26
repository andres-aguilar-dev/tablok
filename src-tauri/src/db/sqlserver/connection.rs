use std::time::Duration;

use tiberius::{AuthMethod, Client, EncryptionLevel};
use tokio::net::TcpStream;
use tokio_util::compat::TokioAsyncWriteCompatExt;

use super::MsClient;
use crate::error::{AppError, AppResult};
use crate::model::*;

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
