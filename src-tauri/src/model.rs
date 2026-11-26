use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Postgres,
    Sqlserver,
}

/// Modo TLS de Postgres. Como en libpq, `require` cifra pero no valida el certificado.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SslMode {
    Disable,
    #[default]
    Prefer,
    Require,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionConfig {
    pub id: String,
    pub name: String,
    pub engine: Engine,
    pub host: String,
    pub port: u16,
    pub username: String,
    /// Base de datos a la que se conecta primero (también la que se abre en el árbol)
    pub database: String,
    /// Solo Postgres
    #[serde(default)]
    pub ssl_mode: SslMode,
    /// Solo SQL Server: cifrar todo el tráfico (si no, solo el login)
    #[serde(default)]
    pub encrypt: bool,
    /// Solo SQL Server: aceptar certificados autofirmados
    #[serde(default)]
    pub trust_cert: bool,
    /// Guardar la contraseña en el Llavero de macOS
    #[serde(default)]
    pub save_password: bool,
}

impl ConnectionConfig {
    pub fn default_database(&self) -> &str {
        match (self.database.trim(), self.engine) {
            ("", Engine::Postgres) => "postgres",
            ("", Engine::Sqlserver) => "master",
            (database, _) => database,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbObject {
    pub name: String,
    /// table | view | materialized_view | foreign_table
    pub kind: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ColumnDetail {
    pub name: String,
    /// Tipo completo, tal como se usa en un CAST (ej: `character varying(100)`, `nvarchar(50)`)
    pub data_type: String,
    pub nullable: bool,
    pub default: Option<String>,
    pub is_primary_key: bool,
    pub is_identity: bool,
    /// Columna generada/calculada: no se puede editar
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

/// Tabla y columna de origen de una columna del resultado (para saber si se puede editar)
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
    /// rows: devolvió filas | command: solo filas afectadas / mensajes
    pub kind: &'static str,
    pub columns: Vec<ResultColumn>,
    /// Los valores llegan como texto ya formateado; `None` es NULL
    pub rows: Vec<Vec<Option<String>>>,
    /// La consulta devolvía más filas que el tope (MAX_ROWS) y se cortó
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
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellValue {
    pub column: String,
    pub value: Option<String>,
}

/// Una fila editada: `key` identifica la fila (valores originales de la PK) y `values` son los cambios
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportColumn {
    pub name: String,
    /// Columna numérica: sus celdas van como número en el Excel
    pub numeric: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportRequest {
    /// Nombre sugerido en el diálogo de guardar, sin extensión
    pub file_name: String,
    pub columns: Vec<ExportColumn>,
    pub rows: Vec<Vec<Option<String>>>,
}
