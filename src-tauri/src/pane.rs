//! Gizli sayfanın içeriğini gösteren panel.
//!
//! İşletim sistemi yalnızca pencereleri yakalamadan çıkarabilir, bir pencerenin parçasını değil.
//! Bu yüzden gizli sayfanın içeriği, ana pencerenin sağ tarafının tam üstüne oturan çerçevesiz
//! ikinci bir pencerede açılır. İzleyici onun yerine altındaki "gizli sayfa" yazısını görür.

use crate::{lang, lock, main_window, shield, App, Res};
use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const LABEL: &str = "pane";

#[derive(Deserialize, Serialize, Clone, Copy, Default, Debug)]
pub struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

#[derive(Default)]
pub struct Pane {
    /// Açık gizli sayfa.
    note: Option<String>,
    /// İçerik çizildi ve pencerenin yayından gizlendiği doğrulandı.
    ready: bool,
    /// Ana pencerede bir menü ya da soru kutusu açık; panel önünü kapatmasın.
    suspended: bool,
    rect: Rect,
}

/// Pencere gizlemenin olmadığı sistemde panel bir şey kazandırmaz.
/// `ROBZ_NOTES_PANE=1` onu testlerde Linux'ta da açar.
pub fn works(support: shield::Support) -> bool {
    support != shield::Support::None || std::env::var_os("ROBZ_NOTES_PANE").is_some_and(|v| v == "1")
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

pub fn protect(app: &AppHandle) {
    if let Some(w) = window(app) {
        shield::apply(&w, true, app.state::<App>().support);
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(w) = window(app) {
        let _ = w.hide();
    }
}

/// Paneli ana penceredeki yerine oturtur.
pub fn place(app: &AppHandle) {
    let rect = lock(&app.state::<App>().pane).rect;
    let (Some(pane), Ok(main)) = (window(app), main_window(app)) else { return };
    let (Ok(origin), Ok(scale)) = (main.inner_position(), main.scale_factor()) else { return };
    let _ = pane.set_position(PhysicalPosition::new(
        origin.x + (rect.x * scale).round() as i32,
        origin.y + (rect.y * scale).round() as i32,
    ));
    let _ = pane.set_size(LogicalSize::new(rect.w.max(1.0), rect.h.max(1.0)));
}

/// Panel ekrandaysa klavyeyi ona verir.
pub fn focus(app: &AppHandle) {
    if let Some(w) = window(app).filter(|w| w.is_visible().unwrap_or(false)) {
        let _ = w.set_focus();
    }
}

/// Paneli duruma göre gösterir ya da gizler. Ana iş parçacığında çağrılmalıdır.
pub fn refresh(app: &AppHandle) {
    let Some(w) = window(app) else { return };
    let show = {
        let state = app.state::<App>();
        let p = lock(&state.pane);
        p.note.is_some() && p.ready && !p.suspended && p.rect.w > 1.0
    };
    let main_visible = main_window(app).is_ok_and(|m| m.is_visible().unwrap_or(false));
    if show && main_visible {
        place(app);
        protect(app);
        if !w.is_visible().unwrap_or(false) {
            let _ = w.show();
            let _ = w.set_focus();
            place(app);
            protect(app);
        }
    } else {
        let _ = w.hide();
    }
}

fn refresh_soon(app: &AppHandle) -> Res<()> {
    let handle = app.clone();
    app.run_on_main_thread(move || refresh(&handle)).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn pane_open(handle: AppHandle, app: State<App>, id: String, rect: Rect) -> Res<()> {
    {
        let mut p = lock(&app.pane);
        *p = Pane { note: Some(id.clone()), ready: false, suspended: p.suspended, rect };
    }
    if window(&handle).is_some() {
        return handle.emit_to(LABEL, "pane-open", id).map_err(|e| e.to_string());
    }
    let main = main_window(&handle)?;
    let top = lock(&app.settings).always_on_top;
    WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("index.html".into()))
        .title("Robz Notes")
        .initialization_script("window.__ROBZ_PANE__ = true;")
        .parent(&main)
        .and_then(|b| {
            b.decorations(false)
                .shadow(false)
                .resizable(false)
                .skip_taskbar(true)
                .visible(false)
                .content_protected(true)
                .always_on_top(top)
                .disable_drag_drop_handler()
                .inner_size(rect.w.max(1.0), rect.h.max(1.0))
                .build()
        })
        .map(drop)
        .map_err(|e| format!("{}: {e}", lang::t("Gizli sayfa açılamadı", "The hidden page couldn't be opened")))
}

#[tauri::command(async)]
pub fn pane_current(app: State<App>) -> Option<String> {
    lock(&app.pane).note.clone()
}

/// Panel sayfayı çizince çağırır. Gizleme doğrulanmadan panel ekrana gelmez.
#[tauri::command(async)]
pub fn pane_shown(handle: AppHandle, app: State<App>, id: String) -> Res<()> {
    let support = app.support;
    let h = handle.clone();
    handle
        .run_on_main_thread(move || {
            let Some(w) = window(&h) else { return };
            let status = shield::apply(&w, true, support);
            let ok = status.active || support == shield::Support::None;
            {
                let state = h.state::<App>();
                let mut p = lock(&state.pane);
                if p.note.as_deref() != Some(&id) {
                    return;
                }
                p.ready = ok;
            }
            refresh(&h);
            let _ = h.emit_to("main", "pane-status", status);
        })
        .map_err(|e| e.to_string())
}

/// Yeni açılan pencere ilk odağı kaçırabilir; çizildikten sonra yeniden verilir.
/// Başka bir programdayken odak çalınmaz.
#[tauri::command(async)]
pub fn pane_focus(handle: AppHandle) -> Res<()> {
    let h = handle.clone();
    handle
        .run_on_main_thread(move || {
            if main_window(&h).is_ok_and(|m| m.is_focused().unwrap_or(false)) {
                focus(&h);
            }
        })
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn pane_close(handle: AppHandle, app: State<App>) -> Res<()> {
    {
        let mut p = lock(&app.pane);
        if p.note.take().is_none() {
            return Ok(());
        }
        p.ready = false;
    }
    let _ = handle.emit_to(LABEL, "pane-close", ());
    refresh_soon(&handle)
}

#[tauri::command(async)]
pub fn pane_rect(handle: AppHandle, app: State<App>, rect: Rect) -> Res<()> {
    lock(&app.pane).rect = rect;
    refresh_soon(&handle)
}

#[tauri::command(async)]
pub fn pane_suspend(handle: AppHandle, app: State<App>, on: bool) -> Res<()> {
    lock(&app.pane).suspended = on;
    refresh_soon(&handle)
}
