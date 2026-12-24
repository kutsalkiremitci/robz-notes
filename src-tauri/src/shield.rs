//! Pencereyi ekran yakalamadan gizler ve gerçekten gizlendiğini işletim sisteminden doğrular.

use serde::Serialize;
use tauri::WebviewWindow;

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
// Her sistem bu değerlerin yalnızca bir kısmını üretir.
#[allow(dead_code)]
#[serde(rename_all = "camelCase")]
pub enum Support {
    /// Yakalayan programlar pencereyi hiç görmez.
    Full,
    /// Pencere görünür ama içi siyahtır (Windows 10 2004 öncesi).
    Black,
    /// Yalnızca eski yöntemle yakalayan programlardan gizlenir (macOS 15+).
    Partial,
    None,
}

#[derive(Serialize, Clone, Copy, Debug)]
pub struct Status {
    pub want: bool,
    pub active: bool,
    pub support: Support,
}

#[cfg(windows)]
pub fn support() -> Support {
    if windows_version::OsVersion::current().build >= 19041 {
        Support::Full
    } else {
        Support::Black
    }
}

#[cfg(target_os = "macos")]
pub fn support() -> Support {
    let major = std::process::Command::new("sw_vers")
        .arg("-productVersion")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|v| v.trim().split('.').next().and_then(|m| m.parse::<u32>().ok()));
    match major {
        Some(m) if m < 15 => Support::Full,
        _ => Support::Partial,
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn support() -> Support {
    Support::None
}

/// Ana iş parçacığında çağrılmalıdır.
pub fn apply(window: &WebviewWindow, want: bool, support: Support) -> Status {
    let ok = window.set_content_protected(want).is_ok();
    Status { want, active: verify(window, want && ok, support), support }
}

#[cfg(windows)]
fn verify(window: &WebviewWindow, _asked: bool, _support: Support) -> bool {
    use windows_sys::Win32::{
        Graphics::Dwm::DwmFlush,
        UI::WindowsAndMessaging::GetWindowDisplayAffinity,
    };
    let Ok(hwnd) = window.hwnd() else { return false };
    let mut affinity = 0u32;
    // SAFETY: hwnd bu sürecin yaşayan penceresidir, affinity geçerli bir çıktı adresidir.
    unsafe {
        DwmFlush();
        GetWindowDisplayAffinity(hwnd.0 as _, &mut affinity) != 0 && affinity != 0
    }
}

#[cfg(not(windows))]
fn verify(_window: &WebviewWindow, asked: bool, support: Support) -> bool {
    asked && support != Support::None
}
