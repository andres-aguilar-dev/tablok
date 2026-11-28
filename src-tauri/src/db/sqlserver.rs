mod changes;
mod connection;
mod metadata;
mod query;
mod values;

use tiberius::Client;
use tokio::net::TcpStream;
use tokio_util::compat::Compat;

pub use changes::apply_changes;
pub use connection::connect;
pub use metadata::{
    list_databases, list_objects, list_schemas, schema_graph, server_version, table_details, table_sizes, table_storage,
};
pub use query::{run_script, run_select};

pub type MsClient = Client<Compat<TcpStream>>;
