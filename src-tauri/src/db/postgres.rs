mod changes;
mod connection;
mod metadata;
mod query;
mod values;

use std::sync::{Arc, Mutex};

use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::{CancelToken, Client};

use crate::error::AppResult;

pub use connection::connect;

pub struct PgConn {
    pub client: Client,
    /// Server notices (RAISE NOTICE, warnings) from the last query
    notices: Arc<Mutex<Vec<String>>>,
}

pub struct PgCancel {
    token: CancelToken,
    tls: MakeTlsConnector,
}

impl PgCancel {
    pub async fn cancel(&self) -> AppResult<()> {
        Ok(self.token.cancel_query(self.tls.clone()).await?)
    }
}

impl PgConn {
    pub fn is_closed(&self) -> bool {
        self.client.is_closed()
    }

    fn take_notices(&self) -> Vec<String> {
        std::mem::take(&mut *self.notices.lock().unwrap())
    }
}
