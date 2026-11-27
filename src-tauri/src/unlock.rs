//! Password cache with an unlock gate for passwords saved in the system credential store
//! (Touch ID + Keychain on macOS, Windows Hello + Credential Manager on Windows).
//!
//! - A saved password is read from the store only when a connection is opened and nothing is
//!   cached yet; before using it the user authenticates once (Touch ID or the Mac password;
//!   Windows Hello face, fingerprint or PIN).
//! - Concurrent opens of the same connection (tree + tabs) share a single prompt and its outcome.
//! - Disconnecting forgets saved passwords, so the next open asks again. Passwords typed for
//!   connections that don't save them stay cached for the lifetime of the app, as before.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use serde::Serialize;

use crate::error::{AppError, AppResult};

/// Outcome of a failed authentication
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AuthError {
    /// No way to authenticate on this machine: the gate is skipped
    Unavailable,
    /// The user (or the system) dismissed the prompt
    Cancelled,
    /// Authentication failed (wrong fingerprint/password, lockout…), with the system's message
    Failed(String),
}

/// How this platform unlocks saved passwords (names the Settings toggle)
// Each platform only builds its own variant
#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UnlockMethod {
    TouchId,
    WindowsHello,
    None,
}

/// What the Settings dialog shows about the gate
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockStatus {
    pub method: UnlockMethod,
    /// The gate works on this platform (with biometrics or the device password)
    pub supported: bool,
    /// Biometrics (Touch ID) are available; otherwise the device password is asked.
    /// On Windows: Windows Hello is set up (face, fingerprint or PIN).
    pub biometrics: bool,
    /// Why biometrics aren't available, as reported by the system
    pub detail: Option<String>,
}

/// Platform authentication. `authenticate` blocks until the user answers.
pub trait Authenticator: Send + Sync + 'static {
    fn status(&self) -> UnlockStatus;
    fn authenticate(&self, reason: &str) -> Result<(), AuthError>;
}

/// Platforms without an implementation yet: the gate is a no-op
#[cfg_attr(any(target_os = "macos", windows), allow(dead_code))]
pub struct NoAuthenticator;

impl Authenticator for NoAuthenticator {
    fn status(&self) -> UnlockStatus {
        UnlockStatus {
            method: UnlockMethod::None,
            supported: false,
            biometrics: false,
            detail: Some("Not available on this platform".into()),
        }
    }

    fn authenticate(&self, _reason: &str) -> Result<(), AuthError> {
        Err(AuthError::Unavailable)
    }
}

/// Why a saved password couldn't be unlocked (cloned to every caller sharing the attempt)
#[derive(Debug, Clone)]
enum Denied {
    /// Nothing in the credential store: falls back to the password prompt
    NoPassword,
    Auth {
        name: String,
        error: AuthError,
    },
}

impl From<Denied> for AppError {
    fn from(denied: Denied) -> Self {
        match denied {
            Denied::NoPassword => AppError::PasswordRequired,
            Denied::Auth { name, error } => AppError::Locked(match error {
                AuthError::Cancelled => {
                    format!("“{name}” is locked: authentication was cancelled. Try again to unlock it.")
                }
                AuthError::Failed(message) => format!("“{name}” is locked: {message}"),
                AuthError::Unavailable => format!("“{name}” is locked"),
            }),
        }
    }
}

struct Cached {
    password: String,
    /// Saved in the credential store: forgotten on disconnect (and re-authenticated on the next open)
    saved: bool,
}

type Attempt = Shared<BoxFuture<'static, Result<String, Denied>>>;

struct Inner {
    authenticator: Box<dyn Authenticator>,
    required: AtomicBool,
    passwords: Mutex<HashMap<String, Cached>>,
    /// Unlock in progress per connection: concurrent callers await the same attempt
    unlocking: Mutex<HashMap<String, Attempt>>,
    /// One system prompt at a time, even for different connections (held on a blocking thread)
    prompt: Mutex<()>,
}

pub struct Vault {
    inner: Arc<Inner>,
}

impl Vault {
    /// The gate starts required (fail closed) until the frontend sends the user's setting
    pub fn new(authenticator: Box<dyn Authenticator>) -> Self {
        Self {
            inner: Arc::new(Inner {
                authenticator,
                required: AtomicBool::new(true),
                passwords: Mutex::new(HashMap::new()),
                unlocking: Mutex::new(HashMap::new()),
                prompt: Mutex::new(()),
            }),
        }
    }

    pub fn status(&self) -> UnlockStatus {
        self.inner.authenticator.status()
    }

    pub fn set_required(&self, required: bool) {
        self.inner.required.store(required, Ordering::SeqCst);
    }

    /// Cached password, without reading the credential store or authenticating
    pub fn cached(&self, connection_id: &str) -> Option<String> {
        self.inner
            .passwords
            .lock()
            .unwrap()
            .get(connection_id)
            .map(|cached| cached.password.clone())
    }

    /// Caches a password the user just typed. `saved`: it's also in the credential store.
    pub fn remember(&self, connection_id: &str, password: String, saved: bool) {
        self.inner
            .passwords
            .lock()
            .unwrap()
            .insert(connection_id.to_string(), Cached { password, saved });
    }

    /// Forgets the password whatever its origin (the connection was deleted)
    pub fn forget(&self, connection_id: &str) {
        self.inner.passwords.lock().unwrap().remove(connection_id);
    }

    /// Disconnect: forgets a password that came from (or went to) the credential store, so the next
    /// open authenticates again. Typed-only passwords are kept, as before.
    pub fn lock(&self, connection_id: &str) {
        let mut passwords = self.inner.passwords.lock().unwrap();
        if passwords.get(connection_id).is_some_and(|cached| cached.saved) {
            passwords.remove(connection_id);
        }
    }

    /// Password saved in the credential store, behind the gate. `load` reads it (blocking) and is only
    /// called on a cache miss; concurrent calls for the same connection share one attempt.
    pub async fn unlock<F>(&self, connection_id: &str, name: &str, load: F) -> AppResult<String>
    where
        F: FnOnce() -> Option<String> + Send + 'static,
    {
        let attempt = {
            let mut unlocking = self.inner.unlocking.lock().unwrap();
            // Checked under the `unlocking` lock: an attempt caches before leaving the map
            if let Some(password) = self.cached(connection_id) {
                return Ok(password);
            }
            unlocking
                .entry(connection_id.to_string())
                .or_insert_with(|| self.start(connection_id, name, load))
                .clone()
        };
        Ok(attempt.await?)
    }

    fn start<F>(&self, connection_id: &str, name: &str, load: F) -> Attempt
    where
        F: FnOnce() -> Option<String> + Send + 'static,
    {
        let inner = self.inner.clone();
        let id = connection_id.to_string();
        let name = name.to_string();
        let label = name.clone();
        // A task of its own: the attempt completes (and leaves the map) even if every caller goes away
        let task = tokio::spawn(async move {
            let gate = inner.clone();
            let reason = format!("unlock {name}");
            let fallback = name.clone();
            // Credential store access and the system prompt both block: keep them off the async workers
            let outcome = tokio::task::spawn_blocking(move || {
                let password = load().ok_or(Denied::NoPassword)?;
                if gate.required.load(Ordering::SeqCst) {
                    let _prompt = gate.prompt.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    match gate.authenticator.authenticate(&reason) {
                        Ok(()) | Err(AuthError::Unavailable) => {}
                        Err(error) => return Err(Denied::Auth { name, error }),
                    }
                }
                Ok(password)
            })
            .await
            .unwrap_or_else(|error| {
                Err(Denied::Auth {
                    name: fallback,
                    error: AuthError::Failed(error.to_string()),
                })
            });
            if let Ok(password) = &outcome {
                inner.passwords.lock().unwrap().insert(
                    id.clone(),
                    Cached {
                        password: password.clone(),
                        saved: true,
                    },
                );
            }
            inner.unlocking.lock().unwrap().remove(&id);
            outcome
        });
        async move {
            task.await.unwrap_or_else(|error| {
                Err(Denied::Auth {
                    name: label,
                    error: AuthError::Failed(error.to_string()),
                })
            })
        }
        .boxed()
        .shared()
    }
}

#[cfg(target_os = "macos")]
pub use macos::TouchId;

#[cfg(target_os = "macos")]
mod macos {
    use tauri::AppHandle;
    use tauri_plugin_biometric::{AuthOptions, BiometricExt};

    use super::{AuthError, Authenticator, UnlockMethod, UnlockStatus};

    /// Touch ID via LocalAuthentication, with the Mac password as fallback
    pub struct TouchId(pub AppHandle);

    impl Authenticator for TouchId {
        fn status(&self) -> UnlockStatus {
            // `status` only checks biometrics; the Mac password works even without a sensor
            match self.0.biometric().status() {
                Ok(status) => UnlockStatus {
                    method: UnlockMethod::TouchId,
                    supported: true,
                    biometrics: status.is_available,
                    detail: status.error,
                },
                Err(error) => UnlockStatus {
                    method: UnlockMethod::TouchId,
                    supported: true,
                    biometrics: false,
                    detail: Some(error.to_string()),
                },
            }
        }

        fn authenticate(&self, reason: &str) -> Result<(), AuthError> {
            let options = AuthOptions {
                allow_device_credential: true,
                ..Default::default()
            };
            match self.0.biometric().authenticate(reason.to_string(), options) {
                Ok(()) => Ok(()),
                Err(
                    tauri_plugin_biometric::Error::AuthenticationFailed { message, code }
                    | tauri_plugin_biometric::Error::Unavailable { message, code },
                ) => Err(classify(code.as_deref(), message)),
                Err(error) => Err(AuthError::Failed(error.to_string())),
            }
        }
    }

    /// Maps the plugin's LAError codes. Deny by default: only a Mac without a password skips the gate.
    pub(super) fn classify(code: Option<&str>, message: String) -> AuthError {
        match code {
            Some("passcodeNotSet") => AuthError::Unavailable,
            Some("userCancel" | "systemCancel" | "appCancel" | "userFallback") => AuthError::Cancelled,
            _ => AuthError::Failed(message),
        }
    }
}

#[cfg(windows)]
pub use windows_hello::WindowsHello;

#[cfg(windows)]
mod windows_hello {
    use tauri::{AppHandle, Manager};
    use windows::Security::Credentials::UI::{
        UserConsentVerificationResult as Verification, UserConsentVerifier,
        UserConsentVerifierAvailability as Availability,
    };
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::WinRT::IUserConsentVerifierInterop;
    use windows::core::{HSTRING, factory};
    use windows_future::IAsyncOperation;

    use super::{AuthError, Authenticator, UnlockMethod, UnlockStatus};

    /// Windows Hello (face, fingerprint or PIN) via UserConsentVerifier. A desktop (Win32) app must use
    /// the interop with its window handle, which also parents the dialog so it shows in front.
    pub struct WindowsHello(pub AppHandle);

    impl Authenticator for WindowsHello {
        fn status(&self) -> UnlockStatus {
            // `unlock_status` is a sync command (main thread): wait for WinRT on a thread of its own
            let availability = std::thread::spawn(availability)
                .join()
                .unwrap_or_else(|_| Err("Could not check Windows Hello".into()));
            let detail = match &availability {
                Ok(availability) => describe(*availability),
                Err(error) => Some(error.clone()),
            };
            match availability {
                Ok(availability) => UnlockStatus {
                    method: UnlockMethod::WindowsHello,
                    // Unavailable skips the gate (see `classify_availability`), so the toggle is disabled
                    supported: classify_availability(availability) != Err(AuthError::Unavailable),
                    biometrics: availability == Availability::Available,
                    detail,
                },
                // Unknown state: keep the toggle usable, the gate itself fails closed
                Err(_) => UnlockStatus {
                    method: UnlockMethod::WindowsHello,
                    supported: true,
                    biometrics: false,
                    detail,
                },
            }
        }

        // Runs on a blocking thread (see `Vault::start`), so waiting on WinRT here is fine
        fn authenticate(&self, reason: &str) -> Result<(), AuthError> {
            classify_availability(availability().map_err(AuthError::Failed)?)?;
            let window = self
                .0
                .get_webview_window("main")
                .ok_or_else(|| AuthError::Failed("The main window isn't open".into()))?;
            let hwnd = window.hwnd().map_err(|error| AuthError::Failed(error.to_string()))?;
            let message = HSTRING::from(format!("Tablok wants to {reason}"));
            let verification = request(hwnd, &message).map_err(|error| AuthError::Failed(error.message()))?;
            classify_verification(verification)
        }
    }

    /// Shows the Windows Hello prompt over `hwnd` and waits for the answer
    fn request(hwnd: HWND, message: &HSTRING) -> windows::core::Result<Verification> {
        let interop = factory::<UserConsentVerifier, IUserConsentVerifierInterop>()?;
        // SAFETY: `hwnd` is the main window's live handle and `message` outlives the call
        let operation: IAsyncOperation<Verification> =
            unsafe { interop.RequestVerificationForWindowAsync(hwnd, message)? };
        operation.join()
    }

    fn availability() -> Result<Availability, String> {
        UserConsentVerifier::CheckAvailabilityAsync()
            .and_then(|operation| operation.join())
            .map_err(|error| error.message())
    }

    fn describe(availability: Availability) -> Option<String> {
        match availability {
            Availability::Available => None,
            Availability::DeviceNotPresent => Some("No Windows Hello device is available".into()),
            Availability::NotConfiguredForUser => {
                Some("Windows Hello isn't set up (Settings › Accounts › Sign-in options)".into())
            }
            Availability::DisabledByPolicy => Some("Windows Hello is disabled by policy".into()),
            Availability::DeviceBusy => Some("Windows Hello is busy".into()),
            _ => Some("Windows Hello is unavailable".into()),
        }
    }

    /// Only a PC where Windows Hello can't be used at all skips the gate (like a Mac without a
    /// password); a busy device or an unknown state denies.
    pub(super) fn classify_availability(availability: Availability) -> Result<(), AuthError> {
        match availability {
            Availability::Available => Ok(()),
            Availability::DeviceNotPresent | Availability::NotConfiguredForUser | Availability::DisabledByPolicy => {
                Err(AuthError::Unavailable)
            }
            other => Err(AuthError::Failed(
                describe(other).unwrap_or_else(|| "Windows Hello is unavailable".into()),
            )),
        }
    }

    /// Maps the prompt's outcome. Deny by default.
    pub(super) fn classify_verification(verification: Verification) -> Result<(), AuthError> {
        match verification {
            Verification::Verified => Ok(()),
            Verification::Canceled => Err(AuthError::Cancelled),
            Verification::DeviceNotPresent | Verification::NotConfiguredForUser | Verification::DisabledByPolicy => {
                Err(AuthError::Unavailable)
            }
            Verification::DeviceBusy => Err(AuthError::Failed("Windows Hello is busy. Try again.".into())),
            Verification::RetriesExhausted => Err(AuthError::Failed("Too many failed attempts.".into())),
            _ => Err(AuthError::Failed("Windows Hello couldn't verify you.".into())),
        }
    }
}

/// The authenticator for this platform
pub fn platform_authenticator(app: &tauri::AppHandle) -> Box<dyn Authenticator> {
    #[cfg(target_os = "macos")]
    {
        Box::new(TouchId(app.clone()))
    }
    #[cfg(windows)]
    {
        Box::new(WindowsHello(app.clone()))
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = app;
        Box::new(NoAuthenticator)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::time::Duration;

    /// Answers every prompt with `answer` after a short delay, counting the prompts
    struct Fake {
        prompts: Arc<AtomicUsize>,
        answer: Result<(), AuthError>,
    }

    impl Authenticator for Fake {
        fn status(&self) -> UnlockStatus {
            UnlockStatus {
                method: UnlockMethod::TouchId,
                supported: true,
                biometrics: true,
                detail: None,
            }
        }

        fn authenticate(&self, _reason: &str) -> Result<(), AuthError> {
            self.prompts.fetch_add(1, Ordering::SeqCst);
            std::thread::sleep(Duration::from_millis(50));
            self.answer.clone()
        }
    }

    fn vault(answer: Result<(), AuthError>) -> (Vault, Arc<AtomicUsize>) {
        let prompts = Arc::new(AtomicUsize::new(0));
        let fake = Fake {
            prompts: prompts.clone(),
            answer,
        };
        (Vault::new(Box::new(fake)), prompts)
    }

    fn keychain() -> Option<String> {
        Some("secret".into())
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn concurrent_opens_share_one_prompt() {
        let (vault, prompts) = vault(Ok(()));
        let results = futures_util::future::join_all((0..8).map(|_| vault.unlock("a", "Prod", keychain))).await;
        assert!(results.iter().all(|r| r.as_deref().ok() == Some("secret")));
        assert_eq!(prompts.load(Ordering::SeqCst), 1);

        // Cached: no more prompts until disconnect
        assert_eq!(vault.unlock("a", "Prod", keychain).await.unwrap(), "secret");
        assert_eq!(prompts.load(Ordering::SeqCst), 1);

        vault.lock("a");
        assert_eq!(vault.cached("a"), None);
        vault.unlock("a", "Prod", keychain).await.unwrap();
        assert_eq!(prompts.load(Ordering::SeqCst), 2);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn a_cancelled_prompt_fails_every_waiter_and_the_next_open_asks_again() {
        let (vault, prompts) = vault(Err(AuthError::Cancelled));
        let results = futures_util::future::join_all((0..5).map(|_| vault.unlock("a", "Prod", keychain))).await;
        assert_eq!(prompts.load(Ordering::SeqCst), 1);
        for result in results {
            let error = result.unwrap_err();
            assert!(matches!(error, AppError::Locked(_)));
            assert_ne!(error.to_string(), "PASSWORD_REQUIRED");
            assert!(error.to_string().contains("“Prod” is locked"));
        }
        assert_eq!(vault.cached("a"), None);

        assert!(vault.unlock("a", "Prod", keychain).await.is_err());
        assert_eq!(prompts.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn failures_carry_the_system_message() {
        let (vault, _) = vault(Err(AuthError::Failed("Biometry is locked out.".into())));
        let error = vault.unlock("a", "Prod", keychain).await.unwrap_err();
        assert_eq!(error.to_string(), "“Prod” is locked: Biometry is locked out.");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 4)]
    async fn different_connections_prompt_separately_one_at_a_time() {
        let (vault, prompts) = vault(Ok(()));
        let started = std::time::Instant::now();
        let (a, b) = tokio::join!(vault.unlock("a", "A", keychain), vault.unlock("b", "B", keychain));
        assert!(a.is_ok() && b.is_ok());
        assert_eq!(prompts.load(Ordering::SeqCst), 2);
        // Each fake prompt takes 50 ms: never shown at the same time
        assert!(started.elapsed() >= Duration::from_millis(100));
    }

    #[tokio::test]
    async fn skips_the_prompt_when_not_required_or_unavailable() {
        let (vault, prompts) = vault(Ok(()));
        vault.set_required(false);
        assert_eq!(vault.unlock("a", "A", keychain).await.unwrap(), "secret");
        assert_eq!(prompts.load(Ordering::SeqCst), 0);

        let vault = Vault::new(Box::new(NoAuthenticator));
        assert_eq!(vault.unlock("a", "A", keychain).await.unwrap(), "secret");
        assert_eq!(vault.cached("a").as_deref(), Some("secret"));
    }

    #[tokio::test]
    async fn an_empty_keychain_asks_for_the_password_without_prompting() {
        let (vault, prompts) = vault(Ok(()));
        let error = vault.unlock("a", "A", || None).await.unwrap_err();
        assert!(matches!(error, AppError::PasswordRequired));
        assert_eq!(prompts.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn disconnect_forgets_saved_passwords_but_keeps_typed_ones() {
        let (vault, _) = vault(Ok(()));
        vault.remember("saved", "s".into(), true);
        vault.remember("typed", "t".into(), false);
        vault.lock("saved");
        vault.lock("typed");
        assert_eq!(vault.cached("saved"), None);
        assert_eq!(vault.cached("typed").as_deref(), Some("t"));

        vault.forget("typed");
        assert_eq!(vault.cached("typed"), None);
    }

    #[test]
    fn the_gate_is_required_by_default() {
        let (vault, _) = vault(Ok(()));
        assert!(vault.inner.required.load(Ordering::SeqCst));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn classifies_local_authentication_errors_deny_by_default() {
        use macos::classify;
        assert_eq!(classify(Some("passcodeNotSet"), "x".into()), AuthError::Unavailable);
        assert_eq!(classify(Some("userCancel"), "x".into()), AuthError::Cancelled);
        assert_eq!(classify(Some("systemCancel"), "x".into()), AuthError::Cancelled);
        assert_eq!(
            classify(Some("biometryLockout"), "Locked out".into()),
            AuthError::Failed("Locked out".into())
        );
        assert_eq!(classify(None, "Unknown".into()), AuthError::Failed("Unknown".into()));
    }

    #[cfg(windows)]
    #[test]
    fn classifies_windows_hello_outcomes_deny_by_default() {
        use windows::Security::Credentials::UI::{
            UserConsentVerificationResult as Verification, UserConsentVerifierAvailability as Availability,
        };
        use windows_hello::{classify_availability, classify_verification};

        assert_eq!(classify_availability(Availability::Available), Ok(()));
        for unavailable in [
            Availability::DeviceNotPresent,
            Availability::NotConfiguredForUser,
            Availability::DisabledByPolicy,
        ] {
            assert_eq!(classify_availability(unavailable), Err(AuthError::Unavailable));
        }
        assert!(matches!(
            classify_availability(Availability::DeviceBusy),
            Err(AuthError::Failed(_))
        ));
        assert!(matches!(
            classify_availability(Availability(42)),
            Err(AuthError::Failed(_))
        ));

        assert_eq!(classify_verification(Verification::Verified), Ok(()));
        assert_eq!(classify_verification(Verification::Canceled), Err(AuthError::Cancelled));
        assert_eq!(
            classify_verification(Verification::NotConfiguredForUser),
            Err(AuthError::Unavailable)
        );
        for denied in [
            Verification::DeviceBusy,
            Verification::RetriesExhausted,
            Verification(42),
        ] {
            assert!(matches!(classify_verification(denied), Err(AuthError::Failed(_))));
        }
    }

    #[test]
    fn status_names_the_platform_method() {
        let json = serde_json::to_value(NoAuthenticator.status()).unwrap();
        assert_eq!(json["method"], "none");
        assert_eq!(serde_json::to_value(UnlockMethod::TouchId).unwrap(), "touchId");
        assert_eq!(
            serde_json::to_value(UnlockMethod::WindowsHello).unwrap(),
            "windowsHello"
        );
    }
}
