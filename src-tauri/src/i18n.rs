//! Language of the native UI (macOS menu, file dialogs). The frontend owns the choice (it's in its
//! settings) and sends it with `set_language` at startup and whenever it changes.

use std::sync::atomic::{AtomicU8, Ordering};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Language {
    English,
    Spanish,
}

impl Language {
    /// From the frontend's language code (`"en"`, `"es"`); unknown codes are English
    pub fn from_code(code: &str) -> Self {
        match code {
            "es" => Language::Spanish,
            _ => Language::English,
        }
    }
}

static CURRENT: AtomicU8 = AtomicU8::new(0);

pub fn current() -> Language {
    match CURRENT.load(Ordering::Relaxed) {
        1 => Language::Spanish,
        _ => Language::English,
    }
}

pub fn set(language: Language) {
    CURRENT.store(
        match language {
            Language::English => 0,
            Language::Spanish => 1,
        },
        Ordering::Relaxed,
    );
}

/// The text in the current language
pub fn tr(english: &'static str, spanish: &'static str) -> &'static str {
    match current() {
        Language::English => english,
        Language::Spanish => spanish,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_text_of_the_current_language() {
        assert_eq!(Language::from_code("es"), Language::Spanish);
        assert_eq!(Language::from_code("fr"), Language::English);
        set(Language::Spanish);
        assert_eq!(tr("Close Tab", "Cerrar pestaña"), "Cerrar pestaña");
        set(Language::English);
        assert_eq!(tr("Close Tab", "Cerrar pestaña"), "Close Tab");
    }
}
