use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use postgres_native_tls::MakeTlsConnector;
use tokio_postgres::AsyncMessage;
use tokio_postgres::config::SslMode as PgSslMode;

use super::{PgCancel, PgConn};
use crate::error::{AppError, AppResult};
use crate::i18n::tr;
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
        .ssl_mode(pg_ssl_mode(config.ssl_mode));

    let tls = MakeTlsConnector::new(tls_connector(config)?);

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

/// tokio-postgres only decides whether to encrypt: the certificate is checked by the TLS connector
fn pg_ssl_mode(mode: SslMode) -> PgSslMode {
    match mode {
        SslMode::Disable => PgSslMode::Disable,
        SslMode::Prefer => PgSslMode::Prefer,
        SslMode::Require | SslMode::VerifyCa | SslMode::VerifyFull => PgSslMode::Require,
    }
}

/// What the TLS connector skips in each mode
#[derive(Debug, PartialEq, Eq)]
struct TlsChecks {
    accept_invalid_certs: bool,
    accept_invalid_hostnames: bool,
}

fn tls_checks(mode: SslMode) -> TlsChecks {
    let (accept_invalid_certs, accept_invalid_hostnames) = match mode {
        // Same as libpq with sslmode=prefer/require: encryption without validating the certificate
        SslMode::Disable | SslMode::Prefer | SslMode::Require => (true, true),
        // The certificate chain, but not that it was issued for this host
        SslMode::VerifyCa => (false, true),
        SslMode::VerifyFull => (false, false),
    };
    TlsChecks {
        accept_invalid_certs,
        accept_invalid_hostnames,
    }
}

fn tls_connector(config: &ConnectionConfig) -> AppResult<native_tls::TlsConnector> {
    let checks = tls_checks(config.ssl_mode);
    let mut builder = native_tls::TlsConnector::builder();
    builder
        .danger_accept_invalid_certs(checks.accept_invalid_certs)
        .danger_accept_invalid_hostnames(checks.accept_invalid_hostnames);
    // Only read when it is used, so a file that went away doesn't break the other modes
    let root_cert = config.ssl_root_cert.trim();
    if config.ssl_mode.verifies() && !root_cert.is_empty() {
        for certificate in root_certificates(root_cert)? {
            builder.add_root_certificate(certificate);
        }
    }
    Ok(builder.build()?)
}

const PEM_BEGIN: &str = "-----BEGIN CERTIFICATE-----";
const PEM_END: &str = "-----END CERTIFICATE-----";

/// The CA certificates of a PEM file, which trusts them in addition to the system ones. A bundle
/// holds several (e.g. the one of RDS) and native-tls parses one at a time.
fn root_certificates(path: &str) -> AppResult<Vec<native_tls::Certificate>> {
    let failed = |reason: String| {
        AppError::msg(format!(
            "{} ({path}): {reason}",
            tr(
                "Can't load the CA certificate file",
                "No se puede cargar el archivo de certificado CA"
            )
        ))
    };
    let bytes = std::fs::read(path).map_err(|error| failed(error.to_string()))?;
    let text = String::from_utf8_lossy(&bytes);
    let mut certificates = Vec::new();
    let mut rest = text.as_ref();
    while let Some(start) = rest.find(PEM_BEGIN) {
        let Some(length) = rest[start..].find(PEM_END) else {
            break;
        };
        let end = start + length + PEM_END.len();
        let certificate = native_tls::Certificate::from_pem(&rest.as_bytes()[start..end])
            .map_err(|error| failed(error.to_string()))?;
        certificates.push(certificate);
        rest = &rest[end..];
    }
    if certificates.is_empty() {
        return Err(failed(
            tr(
                "it has no PEM certificates (-----BEGIN CERTIFICATE-----)",
                "no contiene certificados PEM (-----BEGIN CERTIFICATE-----)",
            )
            .to_string(),
        ));
    }
    Ok(certificates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::tests::temp_dir;

    /// Two self-signed test CAs, as in a bundle
    const BUNDLE: &str = "\
-----BEGIN CERTIFICATE-----
MIIBQjCB6KADAgECAgkAyGkp9+22qtYwCgYIKoZIzj0EAwIwGzEZMBcGA1UEAwwQ
VGFibG9rIHRlc3QgQ0EgYTAgFw0yNjExMjcyMTEyMDFaGA8yMTI2MTEwMzIxMTIw
MVowGzEZMBcGA1UEAwwQVGFibG9rIHRlc3QgQ0EgYTBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABNDARWFqZeJ1Yd+ekIH7491cGrK/KA5yEzvjTq4ihBOp1xuJtPLy
AZ9bk4ZfqGJ9ZJJNQvOqUGEX4L1zShdBSFmjEzARMA8GA1UdEwEB/wQFMAMBAf8w
CgYIKoZIzj0EAwIDSQAwRgIhALKdXh8T9HG5+J3oVwBK38/2qBnWFzmxQfNXOrV5
o0mGAiEAzeKm6rHkMiOk2LOqyIcb3RswRWX5nA/wpbcZs35J6OI=
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIBQTCB6KADAgECAgkA9hbKFkK78qkwCgYIKoZIzj0EAwIwGzEZMBcGA1UEAwwQ
VGFibG9rIHRlc3QgQ0EgYjAgFw0yNjExMjcyMTEyMDFaGA8yMTI2MTEwMzIxMTIw
MVowGzEZMBcGA1UEAwwQVGFibG9rIHRlc3QgQ0EgYjBZMBMGByqGSM49AgEGCCqG
SM49AwEHA0IABN+w3VI8OU6CcTaLZuf0YvvZ20IDLcp6HGudsURQu5dlP418rJ9+
ejK6nJBh/IeelbJTfzvn1HwHm0/0pf7WkeCjEzARMA8GA1UdEwEB/wQFMAMBAf8w
CgYIKoZIzj0EAwIDSAAwRQIgH01kYRI7U8lSJD69ya2GbfFT7fJNZMU3WjDCHESz
nKgCIQDP3YLW7FZorgvOfWDjlskYp5xtBk7fuUgPnDIn31mC+Q==
-----END CERTIFICATE-----
";

    fn config(ssl_mode: SslMode, ssl_root_cert: &str) -> ConnectionConfig {
        ConnectionConfig {
            id: "pg".into(),
            name: "Pg".into(),
            engine: Engine::Postgres,
            host: "localhost".into(),
            port: 5432,
            username: "postgres".into(),
            database: String::new(),
            path: String::new(),
            read_only: false,
            ssl_mode,
            ssl_root_cert: ssl_root_cert.into(),
            encrypt: false,
            trust_cert: false,
            save_password: false,
            folder_id: None,
            tag_id: None,
            order: 0,
        }
    }

    fn checks(accept_invalid_certs: bool, accept_invalid_hostnames: bool) -> TlsChecks {
        TlsChecks {
            accept_invalid_certs,
            accept_invalid_hostnames,
        }
    }

    #[test]
    fn verify_modes_always_encrypt() {
        assert_eq!(pg_ssl_mode(SslMode::Disable), PgSslMode::Disable);
        assert_eq!(pg_ssl_mode(SslMode::Prefer), PgSslMode::Prefer);
        assert_eq!(pg_ssl_mode(SslMode::Require), PgSslMode::Require);
        assert_eq!(pg_ssl_mode(SslMode::VerifyCa), PgSslMode::Require);
        assert_eq!(pg_ssl_mode(SslMode::VerifyFull), PgSslMode::Require);
    }

    #[test]
    fn only_the_verify_modes_validate_the_certificate() {
        assert_eq!(tls_checks(SslMode::Prefer), checks(true, true));
        assert_eq!(tls_checks(SslMode::Require), checks(true, true));
        // The chain, whatever the host name
        assert_eq!(tls_checks(SslMode::VerifyCa), checks(false, true));
        assert_eq!(tls_checks(SslMode::VerifyFull), checks(false, false));
    }

    #[test]
    fn loads_every_certificate_of_a_bundle() {
        let dir = temp_dir("pg-ca-bundle");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("bundle.pem");
        // Text around the certificates is ignored, as OpenSSL does
        std::fs::write(&path, format!("# Test CAs\n{BUNDLE}")).unwrap();
        let path = path.to_string_lossy();
        assert_eq!(root_certificates(&path).unwrap().len(), 2);
        for mode in [SslMode::VerifyCa, SslMode::VerifyFull] {
            assert!(tls_connector(&config(mode, &path)).is_ok());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_bad_certificate_file_is_a_clear_error() {
        let dir = temp_dir("pg-ca-bad");
        std::fs::create_dir_all(&dir).unwrap();
        let missing = dir.join("missing.pem").to_string_lossy().into_owned();
        let error = tls_connector(&config(SslMode::VerifyFull, &missing)).unwrap_err();
        assert!(error.to_string().contains(&missing), "{error}");

        // Not PEM at all
        let text = dir.join("notes.pem");
        std::fs::write(&text, "not a certificate").unwrap();
        let error = root_certificates(&text.to_string_lossy()).err().unwrap();
        assert!(error.to_string().contains("BEGIN CERTIFICATE"), "{error}");

        // PEM armor around something that is not a certificate
        let broken = dir.join("broken.pem");
        std::fs::write(&broken, format!("{PEM_BEGIN}\nAAAA\n{PEM_END}\n")).unwrap();
        let error = tls_connector(&config(SslMode::VerifyCa, &broken.to_string_lossy())).unwrap_err();
        assert!(error.to_string().contains("broken.pem"), "{error}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_certificate_file_is_only_read_by_the_verify_modes() {
        for mode in [SslMode::Disable, SslMode::Prefer, SslMode::Require] {
            assert!(tls_connector(&config(mode, "/nonexistent/ca.pem")).is_ok());
        }
        // Without a file, the system certificates are the ones trusted
        assert!(tls_connector(&config(SslMode::VerifyFull, "")).is_ok());
    }
}
