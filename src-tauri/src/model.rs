use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Postgres,
    Sqlserver,
    /// A local database file: no server, user or password
    Sqlite,
}

/// Postgres TLS mode, as in libpq: `prefer` and `require` encrypt but do not validate the
/// certificate, `verify-ca` validates its chain and `verify-full` also the host name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum SslMode {
    Disable,
    /// Default of connections saved without a mode; new ones start with `require` (see the dialog)
    #[default]
    Prefer,
    Require,
    VerifyCa,
    VerifyFull,
}

impl SslMode {
    /// Whether the server certificate is validated
    pub fn verifies(self) -> bool {
        matches!(self, SslMode::VerifyCa | SslMode::VerifyFull)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionConfig {
    pub id: String,
    pub name: String,
    pub engine: Engine,
    /// Server engines only (empty for SQLite, so it may be missing)
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub username: String,
    /// Database to connect to first (also the one expanded in the tree). Unused by SQLite.
    #[serde(default)]
    pub database: String,
    /// SQLite only: path of the database file
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub path: String,
    /// SQLite only: open the file read-only (no edits, no writes from scripts)
    #[serde(default, skip_serializing_if = "is_false")]
    pub read_only: bool,
    /// Postgres only
    #[serde(default)]
    pub ssl_mode: SslMode,
    /// Postgres only: PEM file with the CA certificates to trust besides the system ones (libpq's
    /// `sslrootcert`), used by the `verify-ca` and `verify-full` modes
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub ssl_root_cert: String,
    /// SQL Server only: encrypt all traffic (otherwise only the login)
    #[serde(default)]
    pub encrypt: bool,
    /// SQL Server only: accept self-signed certificates
    #[serde(default)]
    pub trust_cert: bool,
    /// Save the password in the system credential store (Keychain / Credential Manager)
    #[serde(default)]
    pub save_password: bool,
    /// Sidebar folder (see `library.rs`); `None` is the root
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<String>,
    /// Tag (Production, Testing, Local or a custom one); `None` is no tag
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tag_id: Option<String>,
    /// Position among the connections of its folder (or the root); ties keep the file order
    #[serde(default, skip_serializing_if = "is_zero")]
    pub order: i64,
}

fn is_zero(value: &i64) -> bool {
    *value == 0
}

fn is_false(value: &bool) -> bool {
    !*value
}

impl ConnectionConfig {
    pub fn default_database(&self) -> &str {
        match (self.database.trim(), self.engine) {
            // A SQLite connection is a single file, always the `main` database
            (_, Engine::Sqlite) => crate::db::sqlite::MAIN,
            ("", Engine::Postgres) => "postgres",
            ("", Engine::Sqlserver) => "master",
            (database, _) => database,
        }
    }

    /// Whether connecting needs a password (SQLite opens a local file)
    pub fn needs_password(&self) -> bool {
        self.engine != Engine::Sqlite
    }

    /// Drops the fields of the other engines, so a SQLite connection is saved without a host and
    /// a server connection without a file
    pub fn normalized(mut self) -> Self {
        if self.engine == Engine::Sqlite {
            self.host.clear();
            self.port = 0;
            self.username.clear();
            self.database.clear();
            self.ssl_mode = SslMode::default();
            self.encrypt = false;
            self.trust_cert = false;
            self.save_password = false;
            self.path = self.path.trim().to_string();
        } else {
            self.path.clear();
            self.read_only = false;
        }
        if self.engine == Engine::Postgres {
            self.ssl_root_cert = self.ssl_root_cert.trim().to_string();
        } else {
            self.ssl_root_cert.clear();
        }
        self
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbObject {
    pub name: String,
    /// table | view | materialized_view | foreign_table
    pub kind: &'static str,
}

/// Space a table takes on disk, as far as the server tells (each part `None` when it can't be read)
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableStorage {
    /// Everything: rows, indexes and out-of-row values
    pub total: Option<i64>,
    /// The rows themselves
    pub data: Option<i64>,
    pub indexes: Option<i64>,
    /// Values stored out of the row: TOAST (Postgres), LOB / row-overflow pages (SQL Server)
    pub external: Option<i64>,
    /// Row count (an estimate on Postgres)
    pub rows: Option<i64>,
    /// Each index, largest first
    pub index_sizes: Vec<IndexSize>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexSize {
    pub name: String,
    pub bytes: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnDetail {
    pub name: String,
    /// Full type, as used in a CAST (e.g. `character varying(100)`, `nvarchar(50)`)
    pub data_type: String,
    pub nullable: bool,
    pub default: Option<String>,
    pub is_primary_key: bool,
    pub is_identity: bool,
    /// Generated/computed column: not editable
    pub is_generated: bool,
    pub comment: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexDetail {
    pub name: String,
    pub columns: String,
    pub is_unique: bool,
    pub is_primary: bool,
    pub method: String,
    pub definition: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignKeyDetail {
    pub name: String,
    pub columns: String,
    pub ref_schema: String,
    pub ref_table: String,
    pub ref_columns: String,
    pub on_update: String,
    pub on_delete: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDetails {
    pub schema: String,
    pub name: String,
    pub kind: &'static str,
    pub columns: Vec<ColumnDetail>,
    pub indexes: Vec<IndexDetail>,
    pub foreign_keys: Vec<ForeignKeyDetail>,
    pub row_estimate: Option<i64>,
    pub size_bytes: Option<i64>,
    pub comment: Option<String>,
}

impl TableDetails {
    pub fn column(&self, name: &str) -> Option<&ColumnDetail> {
        self.columns.iter().find(|column| column.name == name)
    }
}

/// A schema's tables and the foreign keys between them, as the diagram draws them
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchemaGraph {
    pub tables: Vec<GraphTable>,
    /// Only the keys between two tables of the schema
    pub foreign_keys: Vec<GraphForeignKey>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphTable {
    pub name: String,
    pub columns: Vec<GraphColumn>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphColumn {
    pub name: String,
    pub data_type: String,
    pub is_primary_key: bool,
}

/// A foreign key of `table`: its columns and the ones they reference, pair by pair
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphForeignKey {
    pub table: String,
    pub columns: Vec<String>,
    pub ref_table: String,
    pub ref_columns: Vec<String>,
}

/// Source table and column of a result column (used to tell whether it is editable)
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnSource {
    pub schema: String,
    pub table: String,
    pub column: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultColumn {
    pub name: String,
    pub type_name: String,
    /// number | bool | text | datetime | json | uuid | binary
    pub category: &'static str,
    pub source: Option<ColumnSource>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    /// rows: returned rows | command: only affected rows / messages
    pub kind: &'static str,
    pub columns: Vec<ResultColumn>,
    /// Values arrive as already-formatted text; `None` is NULL
    pub rows: Vec<Vec<Option<String>>>,
    /// The query returned more rows than the cap (MAX_ROWS) and was truncated
    pub has_more: bool,
    pub rows_affected: Option<u64>,
    pub elapsed_ms: u64,
    pub messages: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRequest {
    pub tab_id: String,
    pub connection_id: String,
    pub database: String,
    pub sql: String,
    /// Run by the user (Run, ⌘↵, Re-run): goes to the history. Automatic runs (opening a table) don't.
    #[serde(default)]
    pub record: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellValue {
    pub column: String,
    pub value: Option<String>,
}

/// An edited row: `key` identifies the row (original PK values) and `values` holds the changes
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowChange {
    pub key: Vec<CellValue>,
    pub values: Vec<CellValue>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyChangesRequest {
    pub tab_id: String,
    pub connection_id: String,
    pub database: String,
    pub schema: String,
    pub table: String,
    pub changes: Vec<RowChange>,
}

/// File format of an export
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat {
    #[default]
    Xlsx,
    Csv,
    Json,
}

impl ExportFormat {
    pub fn extension(self) -> &'static str {
        match self {
            ExportFormat::Xlsx => "xlsx",
            ExportFormat::Csv => "csv",
            ExportFormat::Json => "json",
        }
    }

    /// Name of the file type in the save dialog
    pub fn label(self) -> &'static str {
        match self {
            ExportFormat::Xlsx => "Excel",
            ExportFormat::Csv => "CSV",
            ExportFormat::Json => "JSON",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportColumn {
    pub name: String,
    /// Category of the result column (`number`, `bool`, `text`…): numeric cells are written as
    /// numbers in Excel and JSON, and bool cells as booleans in JSON
    #[serde(default)]
    pub category: String,
}

impl ExportColumn {
    pub fn is_numeric(&self) -> bool {
        self.category == "number"
    }

    pub fn is_bool(&self) -> bool {
        self.category == "bool"
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    #[serde(default)]
    pub format: ExportFormat,
    /// Suggested name in the save dialog, without extension
    pub file_name: String,
    pub columns: Vec<ExportColumn>,
    pub rows: Vec<Vec<Option<String>>>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn config(engine: Engine, database: &str) -> ConnectionConfig {
        ConnectionConfig {
            id: "id".into(),
            name: "name".into(),
            engine,
            host: "localhost".into(),
            port: 5432,
            username: "user".into(),
            database: database.into(),
            path: String::new(),
            read_only: false,
            ssl_mode: SslMode::Prefer,
            ssl_root_cert: String::new(),
            encrypt: false,
            trust_cert: false,
            save_password: false,
            folder_id: None,
            tag_id: None,
            order: 0,
        }
    }

    #[test]
    fn default_database_depends_on_the_engine() {
        assert_eq!(config(Engine::Postgres, "").default_database(), "postgres");
        assert_eq!(config(Engine::Sqlserver, "   ").default_database(), "master");
        assert_eq!(config(Engine::Sqlserver, " sales ").default_database(), "sales");
        assert_eq!(config(Engine::Sqlite, "").default_database(), "main");
        assert_eq!(config(Engine::Sqlite, "other").default_database(), "main");
    }

    #[test]
    fn sqlite_connections_need_only_a_path() {
        // No host, port, user or database: SQLite connections are saved without them
        let value = json!({
            "id": "s", "name": "Local", "engine": "sqlite",
            "path": r"C:\Users\me\data\app.db", "readOnly": true
        });
        let config: ConnectionConfig = serde_json::from_value(value).unwrap();
        assert_eq!(config.engine, Engine::Sqlite);
        assert_eq!(config.path, r"C:\Users\me\data\app.db");
        assert!(config.read_only && !config.needs_password());
        assert_eq!((config.host.as_str(), config.port), ("", 0));
        let saved = serde_json::to_value(&config).unwrap();
        assert_eq!(saved["engine"], "sqlite");
        assert_eq!(saved["readOnly"], true);
        assert_eq!(saved["path"], r"C:\Users\me\data\app.db");
    }

    #[test]
    fn normalizing_drops_the_other_engines_fields() {
        let mut lite = config(Engine::Sqlite, "app");
        lite.path = "  /data/app.db ".into();
        lite.save_password = true;
        let lite = lite.normalized();
        assert_eq!(lite.path, "/data/app.db");
        assert_eq!((lite.host.as_str(), lite.port, lite.username.as_str()), ("", 0, ""));
        assert!(!lite.save_password && lite.database.is_empty());
        let saved = serde_json::to_value(&lite).unwrap();
        assert_eq!(saved["host"], "");

        let mut pg = config(Engine::Postgres, "app");
        pg.path = "/leftover.db".into();
        pg.read_only = true;
        pg.ssl_root_cert = " /certs/ca.pem ".into();
        let pg = pg.normalized();
        assert!(pg.path.is_empty() && !pg.read_only);
        assert_eq!(pg.host, "localhost");
        assert_eq!(pg.ssl_root_cert, "/certs/ca.pem");
        let saved = serde_json::to_value(&pg).unwrap();
        assert!(saved.get("path").is_none() && saved.get("readOnly").is_none());
        assert_eq!(saved["sslRootCert"], "/certs/ca.pem");

        // The CA file is a Postgres option
        for engine in [Engine::Sqlserver, Engine::Sqlite] {
            let mut other = config(engine, "app");
            other.ssl_root_cert = "/certs/ca.pem".into();
            let saved = serde_json::to_value(other.normalized()).unwrap();
            assert!(saved.get("sslRootCert").is_none());
        }
    }

    #[test]
    fn ssl_modes_use_the_libpq_names() {
        let names = [
            (SslMode::Disable, "disable"),
            (SslMode::Prefer, "prefer"),
            (SslMode::Require, "require"),
            (SslMode::VerifyCa, "verify-ca"),
            (SslMode::VerifyFull, "verify-full"),
        ];
        for (mode, name) in names {
            assert_eq!(serde_json::to_value(mode).unwrap(), name);
            assert_eq!(serde_json::from_value::<SslMode>(json!(name)).unwrap(), mode);
        }
        assert!(SslMode::VerifyCa.verifies() && SslMode::VerifyFull.verifies());
        assert!(!SslMode::Require.verifies() && !SslMode::Prefer.verifies());
    }

    #[test]
    fn connection_uses_the_frontend_field_names() {
        let value = serde_json::to_value(config(Engine::Sqlserver, "app")).unwrap();
        assert_eq!(
            value,
            json!({
                "id": "id", "name": "name", "engine": "sqlserver", "host": "localhost", "port": 5432,
                "username": "user", "database": "app", "sslMode": "prefer", "encrypt": false,
                "trustCert": false, "savePassword": false
            })
        );
        let back: ConnectionConfig = serde_json::from_value(value).unwrap();
        assert_eq!(back.engine, Engine::Sqlserver);
    }

    #[test]
    fn older_connection_files_get_defaults() {
        // Connections saved before the TLS / saved-password options existed
        let old = json!({
            "id": "a", "name": "Old", "engine": "postgres", "host": "db", "port": 5433,
            "username": "u", "database": "d"
        });
        let config: ConnectionConfig = serde_json::from_value(old).unwrap();
        assert_eq!(config.ssl_mode, SslMode::Prefer);
        assert!(config.ssl_root_cert.is_empty());
        assert!(!config.encrypt && !config.trust_cert && !config.save_password);
        // …and before folders, tags and ordering
        assert_eq!((config.folder_id, config.tag_id, config.order), (None, None, 0));
    }

    #[test]
    fn connection_folder_tag_and_order_roundtrip() {
        let mut connection = config(Engine::Postgres, "app");
        connection.folder_id = Some("f1".into());
        connection.tag_id = Some("production".into());
        connection.order = 3;
        let value = serde_json::to_value(&connection).unwrap();
        assert_eq!(value["folderId"], "f1");
        assert_eq!(value["tagId"], "production");
        assert_eq!(value["order"], 3);
        let back: ConnectionConfig = serde_json::from_value(value).unwrap();
        assert_eq!(back.folder_id.as_deref(), Some("f1"));
        assert_eq!(back.tag_id.as_deref(), Some("production"));
        assert_eq!(back.order, 3);
        // Explicit nulls (sent by the frontend when clearing a tag) read as none
        let mut cleared = serde_json::to_value(&connection).unwrap();
        cleared["tagId"] = serde_json::Value::Null;
        assert_eq!(
            serde_json::from_value::<ConnectionConfig>(cleared).unwrap().tag_id,
            None
        );
    }

    #[test]
    fn rejects_unknown_engines_and_invalid_ports() {
        let base = json!({ "id": "a", "name": "n", "host": "h", "username": "u", "database": "d" });
        let with = |engine: &str, port: i64| {
            let mut value = base.clone();
            value["engine"] = json!(engine);
            value["port"] = json!(port);
            serde_json::from_value::<ConnectionConfig>(value)
        };
        assert!(with("postgres", 5432).is_ok());
        assert!(with("sqlite", 0).is_ok());
        assert!(with("mysql", 3306).is_err());
        assert!(with("Postgres", 5432).is_err());
        assert!(with("postgres", 70000).is_err());
        assert!(with("postgres", -1).is_err());
    }

    #[test]
    fn query_result_uses_the_frontend_field_names() {
        let result = QueryResult {
            kind: "rows",
            columns: vec![ResultColumn {
                name: "id".into(),
                type_name: "int4".into(),
                category: "number",
                source: Some(ColumnSource {
                    schema: "public".into(),
                    table: "t".into(),
                    column: "id".into(),
                }),
            }],
            rows: vec![vec![Some("1".into())], vec![None]],
            has_more: true,
            rows_affected: None,
            elapsed_ms: 3,
            messages: vec![],
        };
        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({
                "kind": "rows",
                "columns": [{
                    "name": "id", "typeName": "int4", "category": "number",
                    "source": { "schema": "public", "table": "t", "column": "id" }
                }],
                "rows": [["1"], [null]],
                "hasMore": true,
                "rowsAffected": null,
                "elapsedMs": 3,
                "messages": []
            })
        );
    }

    #[test]
    fn reads_changes_sent_by_the_frontend() {
        let request: ApplyChangesRequest = serde_json::from_value(json!({
            "tabId": "tab-1", "connectionId": "pg", "database": "app", "schema": "public", "table": "users",
            "changes": [{
                "key": [{ "column": "id", "value": "7" }],
                "values": [{ "column": "name", "value": "Ann" }, { "column": "email", "value": null }]
            }]
        }))
        .unwrap();
        let change = &request.changes[0];
        assert_eq!(change.key[0].value.as_deref(), Some("7"));
        assert_eq!(change.values[1].column, "email");
        assert_eq!(change.values[1].value, None);
    }

    #[test]
    fn finds_table_columns_by_exact_name() {
        let column = |name: &str| ColumnDetail {
            name: name.into(),
            data_type: "text".into(),
            nullable: true,
            default: None,
            is_primary_key: false,
            is_identity: false,
            is_generated: false,
            comment: None,
        };
        let details = TableDetails {
            schema: "public".into(),
            name: "t".into(),
            kind: "table",
            columns: vec![column("id"), column("Name")],
            indexes: vec![],
            foreign_keys: vec![],
            row_estimate: None,
            size_bytes: None,
            comment: None,
        };
        assert_eq!(details.column("Name").map(|c| c.name.as_str()), Some("Name"));
        assert!(details.column("name").is_none());
        assert!(details.column("missing").is_none());
    }
}
