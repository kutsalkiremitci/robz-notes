//! Uygulama dili: kullanıcı seçmediyse işletim sisteminin dili Türkçeyse Türkçe, değilse İngilizce.

use std::sync::atomic::{AtomicBool, Ordering};

static TURKISH: AtomicBool = AtomicBool::new(false);

/// `choice` boşsa sistem dili kullanılır.
pub fn set(choice: &str) {
    TURKISH.store(is_turkish(choice, sys_locale::get_locale().as_deref()), Ordering::Relaxed);
}

fn is_turkish(choice: &str, system: Option<&str>) -> bool {
    match choice {
        "tr" => true,
        "en" => false,
        _ => system.is_some_and(|s| s.split(['-', '_']).next().is_some_and(|l| l.eq_ignore_ascii_case("tr"))),
    }
}

pub fn code() -> &'static str {
    t("tr", "en")
}

pub fn t(tr: &'static str, en: &'static str) -> &'static str {
    if TURKISH.load(Ordering::Relaxed) { tr } else { en }
}

#[cfg(test)]
mod tests {
    use super::is_turkish;

    #[test]
    fn system_language_decides_until_the_user_chooses() {
        for (choice, system, turkish) in [
            ("", Some("tr-TR"), true),
            ("", Some("tr_TR"), true),
            ("", Some("en-US"), false),
            ("", Some("trv-TW"), false),
            ("", None, false),
            ("en", Some("tr-TR"), false),
            ("tr", Some("de-DE"), true),
        ] {
            assert_eq!(is_turkish(choice, system), turkish, "{choice} {system:?}");
        }
    }
}
