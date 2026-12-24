mod disk;
mod lang;
mod pane;
mod shield;
mod store;
mod update;
mod vault;

use lang::t;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{mpsc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use store::{Category, Note, Patch, Res, Store, Summary, VaultState};
use tauri::{
    http, ipc::InvokeBody, AppHandle, Emitter, Manager, RunEvent, State, WebviewWindow, WindowEvent,
};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

const EXT: &str = "robznote";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
struct Settings {
    /// "tr", "en" ya da sistem dili için boş.
    language: String,
    theme: String,
    /// Pencerenin tamamı yayından gizlenir. Tek tek gizlenen sayfalar buna bağlı değildir.
    shield: bool,
    /// Pencere arkada kalınca notların üstünü örter.
    curtain: bool,
    always_on_top: bool,
    shortcut: String,
    text_size: u8,
    /// 0: çöp kendiliğinden boşalmaz.
    trash_days: u32,
    /// Açılışta ve günde bir yeni sürüm var mı diye GitHub'a bakılır.
    check_updates: bool,
    /// Kilitli sayfalar kaç dakika kullanılmayınca kapanır. 0: uygulama kapanana kadar açık kalır.
    lock_after: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            language: String::new(),
            theme: "dark".into(),
            shield: true,
            curtain: matches!(shield::support(), shield::Support::Partial | shield::Support::None),
            always_on_top: false,
            shortcut: "Ctrl+Shift+Space".into(),
            text_size: 17,
            trash_days: 30,
            check_updates: true,
            lock_after: 5,
        }
    }
}

impl Settings {
    fn load(text: &str) -> Option<Self> {
        let json: Value = serde_json::from_str(text).ok()?;
        // 1.0.0'daki "Seçtiğim sayfalar" seçeneği: pencere görünür, yalnızca gizlenen sayfalar gizli.
        let pages_only = json["scope"] == "page";
        let mut s: Self = serde_json::from_value(json).ok()?;
        s.shield &= !pages_only;
        Some(s)
    }

    /// Gizli sayfanın içeriği ayrı bir panelde mi gösterilmeli?
    /// Pencere yayındaysa gizlenen sayfanın içeriği hiçbir ayara bakılmadan panelde açılır.
    fn uses_pane(&self, page_hidden: bool, pane_works: bool) -> bool {
        page_hidden && pane_works && !self.shield
    }

    /// Ana pencerenin tamamı gizlenmeli mi? Panelin çalıştığı yerde sayfa için gerek kalmaz.
    fn wants_hidden(&self, page_hidden: bool, pane_works: bool) -> bool {
        self.shield || (page_hidden && !pane_works)
    }
}

struct App {
    store: Mutex<Store>,
    settings: Mutex<Settings>,
    support: shield::Support,
    /// Pencerenin şu an gizli olması gerekiyor mu?
    want: Mutex<bool>,
    /// Arayüz hazır olmadan içe aktarılan sayfalar.
    imported: Mutex<Vec<String>>,
    pane: Mutex<pane::Pane>,
    update: Mutex<Option<tauri_plugin_updater::Update>>,
    /// Parola ya da kurtarma kodu ekrandayken pencere ayardan bağımsız gizlenir.
    guard: Mutex<bool>,
    used: Mutex<Instant>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn main_window(app: &AppHandle) -> Res<WebviewWindow> {
    app.get_webview_window("main").ok_or_else(|| t("Pencere bulunamadı.", "Window not found.").into())
}

/// Gizlemeyi ana iş parçacığında uygular ve bitmesini bekler. Yalnızca async komutlardan çağrılır.
fn set_shield(app: &AppHandle, want: bool) -> Res<shield::Status> {
    let state = app.state::<App>();
    *lock(&state.want) = want;
    let support = state.support;
    let window = main_window(app)?;
    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(shield::apply(&window, want, support));
    })
    .map_err(|e| e.to_string())?;
    rx.recv().map_err(|e| e.to_string())
}

fn reapply_shield(app: &AppHandle) {
    let state = app.state::<App>();
    let want = *lock(&state.want);
    if let Ok(w) = main_window(app) {
        shield::apply(&w, want, state.support);
    }
    pane::protect(app);
}

fn any_focused(app: &AppHandle) -> bool {
    app.webview_windows().values().any(|w| w.is_focused().unwrap_or(false))
}

fn show_window(app: &AppHandle) {
    if let Ok(w) = main_window(app) {
        reapply_shield(app);
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
        reapply_shield(app);
        pane::refresh(app);
        pane::focus(app);
    }
}

fn toggle_window(app: &AppHandle) {
    if let Ok(w) = main_window(app) {
        if w.is_visible().unwrap_or(false) && any_focused(app) {
            pane::hide(app);
            let _ = w.hide();
        } else {
            show_window(app);
        }
    }
}

fn bind_shortcut(app: &AppHandle, keys: &str) -> Res<()> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    if keys.is_empty() {
        return Ok(());
    }
    gs.on_shortcut(keys, |app, _, e| {
        if e.state == ShortcutState::Pressed {
            toggle_window(app);
        }
    })
    .map_err(|_| match lang::code() {
        "tr" => format!("{keys} kullanılamıyor. Başka bir program almış olabilir, farklı bir kısayol seç."),
        _ => format!("{keys} isn't available. Another program may be using it, so choose a different shortcut."),
    })
}

// ---- Komutlar ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Boot {
    settings: Settings,
    notes: Vec<Summary>,
    categories: Vec<Category>,
    last: Option<String>,
    /// Bu sistemde gizli sayfa içeriği ayrı panelde gösterilebiliyor mu?
    pane_works: bool,
    /// Güncellemeden sonraki ilk açılışta bir önceki sürüm.
    updated_from: Option<String>,
    os: &'static str,
    version: &'static str,
}

#[tauri::command(async)]
fn boot(app: State<App>) -> Res<Boot> {
    let store = lock(&app.store);
    let version = env!("CARGO_PKG_VERSION");
    let before = store.kv_get("version")?;
    if before.as_deref() != Some(version) {
        store.kv_set("version", version)?;
    }
    let imported = std::mem::take(&mut *lock(&app.imported));
    Ok(Boot {
        settings: lock(&app.settings).clone(),
        notes: store.list()?,
        categories: store.categories()?,
        last: imported.into_iter().next().or(store.kv_get("last")?),
        pane_works: pane::works(app.support),
        updated_from: before.filter(|v| v != version),
        os: std::env::consts::OS,
        version,
    })
}

/// Arayüz ilk kez çizilince çağrılır.
#[tauri::command(async)]
fn ready(handle: AppHandle) -> Res<()> {
    let h = handle.clone();
    handle.run_on_main_thread(move || show_window(&h)).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn list_notes(app: State<App>) -> Res<Vec<Summary>> {
    lock(&app.store).list()
}

/// Gizli bir sayfanın içeriği, pencere yayından gizlenmeden arayüze verilmez.
#[tauri::command(async)]
fn open_note(handle: AppHandle, app: State<App>, window: WebviewWindow, id: String) -> Res<Note> {
    let note = lock(&app.store).get(&id)?;
    let pane_works = pane::works(app.support);
    let settings = lock(&app.settings).clone();
    if settings.uses_pane(note.summary.hidden, pane_works) && window.label() != pane::LABEL {
        return Err(t("Gizli sayfa yayında görünen pencerede açılamaz.", "A hidden page can't be opened in a window that shows on stream.").into());
    }
    let want = settings.wants_hidden(note.summary.hidden, pane_works);
    if want {
        set_shield(&handle, true)?;
    }
    lock(&app.store).kv_set("last", &id)?;
    Ok(note)
}

/// Sayfa ekrana çizildikten sonra çağrılır; gerekiyorsa pencereyi yeniden görünür yapar.
#[tauri::command(async)]
fn settle_shield(handle: AppHandle, app: State<App>, id: Option<String>) -> Res<shield::Status> {
    let hidden = match &id {
        Some(id) => lock(&app.store).is_hidden(id)?,
        None => false,
    };
    let want = *lock(&app.guard) || lock(&app.settings).wants_hidden(hidden, pane::works(app.support));
    set_shield(&handle, want)
}

/// `on: false` yalnızca işareti kaldırır; gerçek durumu ardından çağrılan `settle_shield` uygular.
#[tauri::command(async)]
fn guard_shield(handle: AppHandle, app: State<App>, on: bool) -> Res<()> {
    *lock(&app.guard) = on;
    if on {
        set_shield(&handle, true)?;
    }
    Ok(())
}

// ---- Kilitli sayfalar ----

#[tauri::command(async)]
fn vault_state(app: State<App>) -> Res<VaultState> {
    lock(&app.store).vault_state()
}

#[tauri::command(async)]
fn vault_create(app: State<App>, password: String) -> Res<Vec<String>> {
    touch(app.clone());
    lock(&app.store).create_vault(&Zeroizing::new(password))
}

#[tauri::command(async)]
fn vault_unlock(handle: AppHandle, app: State<App>, secret: String) -> Res<VaultState> {
    touch(app.clone());
    let state = lock(&app.store).unlock(&Zeroizing::new(secret))?;
    let _ = handle.emit("vault-changed", ());
    Ok(state)
}

#[tauri::command(async)]
fn vault_lock(handle: AppHandle, app: State<App>) {
    lock(&app.store).lock();
    let _ = handle.emit("vault-changed", ());
}

#[tauri::command(async)]
fn vault_password(app: State<App>, old: String, new: String) -> Res<()> {
    lock(&app.store).change_password(&Zeroizing::new(old), &Zeroizing::new(new))
}

#[tauri::command(async)]
fn vault_codes(app: State<App>, password: String) -> Res<Vec<String>> {
    lock(&app.store).renew_codes(&Zeroizing::new(password))
}

/// Arayüz kullanıldıkça çağrılır; kilit süresi baştan başlar.
#[tauri::command(async)]
fn touch(app: State<App>) {
    *lock(&app.used) = Instant::now();
}

/// Süre dolunca arayüze son yazılanı kaydetmesi için haber verir, yanıt gelmezse yine de kilitler.
fn watch_idle(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(5));
        let state = app.state::<App>();
        let after = Duration::from_secs(u64::from(lock(&state.settings).lock_after) * 60);
        let idle = lock(&state.used).elapsed();
        if after.is_zero() || idle < after || !lock(&state.store).any_open() {
            continue;
        }
        if idle > after + Duration::from_secs(20) {
            lock(&state.store).lock();
            let _ = app.emit("vault-changed", ());
        } else {
            let _ = app.emit_to("main", "vault-idle", ());
        }
    });
}

#[tauri::command(async)]
fn app_focused(handle: AppHandle) -> bool {
    any_focused(&handle)
}

#[tauri::command(async)]
fn focus_main(handle: AppHandle) -> Res<()> {
    main_window(&handle)?.set_focus().map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn list_categories(app: State<App>) -> Res<Vec<Category>> {
    lock(&app.store).categories()
}

#[tauri::command(async)]
fn get_settings(app: State<App>) -> Settings {
    lock(&app.settings).clone()
}

/// Arayüz çizilmeden önce sorulur.
#[tauri::command]
fn get_lang() -> &'static str {
    lang::code()
}

#[tauri::command(async)]
fn create_note(app: State<App>, category: Option<String>, parent: Option<String>) -> Res<Summary> {
    let empty = json!({"type":"doc","content":[{"type":"paragraph"}]});
    match parent {
        Some(of) => lock(&app.store).create_child(&of, &empty),
        None => lock(&app.store).create("", &empty, category),
    }
}

#[tauri::command(async)]
fn move_child(app: State<App>, id: String, right: bool) -> Res<()> {
    lock(&app.store).move_child(&id, right)
}

#[tauri::command(async)]
fn detach_child(app: State<App>, id: String) -> Res<Summary> {
    lock(&app.store).detach(&id)
}

#[tauri::command(async)]
fn save_note(app: State<App>, id: String, title: String, doc: Value) -> Res<Summary> {
    lock(&app.store).save(&id, &title, &doc)
}

#[tauri::command(async)]
fn patch_note(app: State<App>, id: String, patch: Patch) -> Res<Summary> {
    lock(&app.store).patch(&id, &patch)
}

#[tauri::command(async)]
fn purge_trash(app: State<App>, id: Option<String>) -> Res<()> {
    lock(&app.store).purge(id.as_deref())
}

#[tauri::command(async)]
fn search_notes(app: State<App>, query: String) -> Res<Vec<String>> {
    lock(&app.store).search(&query)
}

#[tauri::command(async)]
fn save_category(app: State<App>, id: Option<String>, name: String, color: Option<String>) -> Res<Category> {
    lock(&app.store).save_category(id, &name, color)
}

#[tauri::command(async)]
fn delete_category(app: State<App>, id: String) -> Res<()> {
    lock(&app.store).delete_category(&id)
}

#[tauri::command(async)]
fn add_image(app: State<App>, request: tauri::ipc::Request<'_>) -> Res<String> {
    match request.body() {
        InvokeBody::Raw(data) => lock(&app.store).add_image(data),
        _ => Err(t("Resim okunamadı.", "The image couldn't be read.").into()),
    }
}

#[tauri::command(async)]
fn pick_image(handle: AppHandle, app: State<App>) -> Res<Option<String>> {
    let window = main_window(&handle)?;
    let picked = handle
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter(t("Resim", "Image"), &["png", "jpg", "jpeg", "gif", "webp"])
        .blocking_pick_file();
    let Some(path) = picked else { return Ok(None) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let data = std::fs::read(path).map_err(|_| t("Resim dosyası açılamadı.", "The image file couldn't be opened."))?;
    lock(&app.store).add_image(&data).map(Some)
}

/// `ids` boşsa tüm sayfaları yedekler. Vazgeçilirse `false` döner.
#[tauri::command(async)]
fn export_notes(handle: AppHandle, app: State<App>, ids: Option<Vec<String>>, name: String) -> Res<bool> {
    let data = lock(&app.store).export(ids.as_deref())?;
    let name: String = name
        .chars()
        .map(|c| if c.is_control() || "\\/:*?\"<>|".contains(c) { ' ' } else { c })
        .take(80)
        .collect();
    let window = main_window(&handle)?;
    let picked = handle
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Robz Notes", &[EXT])
        .set_file_name(format!("{}.{EXT}", name.trim()))
        .blocking_save_file();
    let Some(path) = picked else { return Ok(false) };
    let mut path = path.into_path().map_err(|e| e.to_string())?;
    if path.extension().is_none() {
        path.set_extension(EXT);
    }
    std::fs::write(path, data).map_err(|_| t("Dosya kaydedilemedi. Başka bir klasör seç.", "The file couldn't be saved. Choose another folder."))?;
    Ok(true)
}

#[tauri::command(async)]
fn import_pick(handle: AppHandle, app: State<App>) -> Res<Vec<String>> {
    let window = main_window(&handle)?;
    let picked = handle
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Robz Notes", &[EXT])
        .blocking_pick_files();
    let mut added = vec![];
    for path in picked.unwrap_or_default() {
        let path = path.into_path().map_err(|e| e.to_string())?;
        let data = std::fs::read(path).map_err(|_| t("Dosya açılamadı.", "The file couldn't be opened."))?;
        added.extend(lock(&app.store).import(&data)?);
    }
    Ok(added)
}

#[tauri::command(async)]
fn import_data(app: State<App>, request: tauri::ipc::Request<'_>) -> Res<Vec<String>> {
    match request.body() {
        InvokeBody::Raw(data) => lock(&app.store).import(data),
        _ => Err(t("Dosya okunamadı.", "The file couldn't be read.").into()),
    }
}

#[tauri::command(async)]
fn save_settings(handle: AppHandle, app: State<App>, settings: Settings) -> Res<()> {
    let old = lock(&app.settings).clone();
    if old.shortcut != settings.shortcut {
        if let Err(e) = bind_shortcut(&handle, &settings.shortcut) {
            let _ = bind_shortcut(&handle, &old.shortcut);
            return Err(e);
        }
    }
    if old.always_on_top != settings.always_on_top {
        main_window(&handle)?
            .set_always_on_top(settings.always_on_top)
            .map_err(|e| e.to_string())?;
    }
    apply_theme(&handle, &settings.theme);
    lang::set(&settings.language);
    let text = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    lock(&app.store).kv_set("settings", &text)?;
    *lock(&app.settings) = settings;
    Ok(())
}

fn apply_theme(app: &AppHandle, theme: &str) {
    let theme = match theme {
        "light" => Some(tauri::Theme::Light),
        "system" => None,
        _ => Some(tauri::Theme::Dark),
    };
    if let Ok(w) = main_window(app) {
        let _ = w.set_theme(theme);
    }
}

#[tauri::command(async)]
fn open_link(handle: AppHandle, url: String) -> Res<()> {
    let lower = url.to_ascii_lowercase();
    if !["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Err(t("Yalnızca web ve e-posta bağlantıları açılabilir.", "Only web and email links can be opened.").into());
    }
    handle.opener().open_url(url, None::<&str>).map_err(|_| t("Bağlantı açılamadı.", "The link couldn't be opened.").into())
}

#[tauri::command(async)]
fn open_data_folder(handle: AppHandle) -> Res<()> {
    let dir = handle.path().app_data_dir().map_err(|e| e.to_string())?;
    handle
        .opener()
        .open_path(dir.to_string_lossy(), None::<&str>)
        .map_err(|_| t("Klasör açılamadı.", "The folder couldn't be opened.").into())
}

/// Metni, pano geçmişine (Win+V) düşmeyecek şekilde kopyalar.
#[tauri::command]
fn copy_secret(clipboard: State<Clipboard>, text: String) -> Res<()> {
    let mut guard = lock(&clipboard.0);
    let set = clipboard_mut(&mut guard)?.set();
    #[cfg(windows)]
    let set = {
        use arboard::SetExtWindows;
        set.exclude_from_history().exclude_from_cloud()
    };
    #[cfg(target_os = "macos")]
    let set = {
        use arboard::SetExtApple;
        set.exclude_from_history()
    };
    #[cfg(target_os = "linux")]
    let set = {
        use arboard::SetExtLinux;
        set.exclude_from_history()
    };
    set.text(text).map_err(|_| t("Kopyalanamadı.", "Couldn't copy.").into())
}

#[tauri::command]
fn read_clipboard(clipboard: State<Clipboard>) -> Res<String> {
    Ok(clipboard_mut(&mut lock(&clipboard.0))?.get_text().unwrap_or_default())
}

/// Linux'ta pano içeriği, onu koyan nesne yaşadığı sürece durur; bu yüzden saklanır.
struct Clipboard(Mutex<Option<arboard::Clipboard>>);

fn clipboard_mut(slot: &mut Option<arboard::Clipboard>) -> Res<&mut arboard::Clipboard> {
    if slot.is_none() {
        *slot = Some(arboard::Clipboard::new().map_err(|_| t("Panoya erişilemedi.", "The clipboard isn't available."))?);
    }
    slot.as_mut().ok_or_else(|| t("Panoya erişilemedi.", "The clipboard isn't available.").into())
}

// ---- Başlangıç ----

/// Çift tıklanan .robznote dosyalarını ekler ve arayüze haber verir.
fn import_paths(app: &AppHandle, paths: impl Iterator<Item = std::path::PathBuf>) {
    let state = app.state::<App>();
    for path in paths.filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case(EXT))) {
        let result = std::fs::read(&path)
            .map_err(|_| t("Dosya açılamadı.", "The file couldn't be opened.").to_string())
            .and_then(|d| lock(&state.store).import(&d));
        match result {
            Ok(ids) => {
                lock(&state.imported).extend(ids.clone());
                let _ = app.emit("imported", ids);
            }
            Err(e) => {
                let _ = app.emit("import-failed", e);
            }
        }
    }
}

fn welcome(support: shield::Support) -> Value {
    let intro = match support {
        shield::Support::Full | shield::Support::Black =>
            t("Bu pencere yayında ve ekran görüntülerinde gizli başlar. Sol üstteki kapağa tıklayınca görünür olur.", "This window starts hidden from streams and screenshots. Click the shutter at the top left to make it visible."),
        shield::Support::Partial | shield::Support::None =>
            t("Bu işletim sistemi pencereyi yayından tam olarak gizleyemiyor. Neler yapabileceğin Ayarlar'da yazıyor.", "This operating system can't fully hide the window from streams. Settings explains what you can do."),
    };
    let task = |text: &str| {
        json!({"type":"taskItem","attrs":{"checked":false},"content":[
            {"type":"paragraph","content":[{"type":"text","text":text}]}]})
    };
    json!({"type":"doc","content":[
        {"type":"paragraph","content":[{"type":"text","text":intro}]},
        {"type":"taskList","content":[
            task(t("Ctrl+N ile yeni bir sayfa aç", "Press Ctrl+N to add a page")),
            task(t("Ctrl+P ile sayfalar arasında geç", "Press Ctrl+P to jump between pages")),
            task(t("Bir şifreyi seçip araç çubuğundaki göz simgesine bas, üstü örtülsün", "Select a password and press the eye icon in the toolbar to cover it")),
            task(t("Ctrl+Shift+Boşluk ile pencereyi oyundayken çağır, aynı tuşla gizle", "Press Ctrl+Shift+Space to call up the window mid-game, and again to put it away"))]}]})
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let cwd = std::path::PathBuf::from(cwd);
            import_paths(app, args.into_iter().skip(1).map(|a| cwd.join(a)));
            show_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[pane::LABEL])
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .register_uri_scheme_protocol("robzimg", |ctx, req| {
            let id = req.uri().path().trim_start_matches('/');
            let found = ctx
                .app_handle()
                .try_state::<App>()
                .and_then(|s| lock(&s.store).image(id).ok().flatten());
            let res = http::Response::builder().header("X-Content-Type-Options", "nosniff");
            match found {
                Some((mime, data)) => res
                    .header("Content-Type", mime)
                    // Tarayıcı önbelleği resimleri diske şifresiz yazmasın.
                    .header("Cache-Control", "no-store")
                    .body(data),
                None => res.status(404).body(vec![]),
            }
            .expect("yanıt başlıkları sabittir")
        })
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let store = Store::open(disk::open(&dir)?)?;
            let settings: Settings = store
                .kv_get("settings")?
                .and_then(|s| Settings::load(&s))
                .unwrap_or_default();
            lang::set(&settings.language);
            if store.kv_get("welcomed")?.is_none() {
                store.create(t("Buradan başla", "Start here"), &welcome(shield::support()), None)?;
                store.kv_set("welcomed", "1")?;
            }
            if settings.trash_days > 0 {
                store.purge_older_than(settings.trash_days)?;
            }
            store.sweep_images()?;

            app.manage(Clipboard(Mutex::new(None)));
            app.manage(App {
                store: Mutex::new(store),
                settings: Mutex::new(settings.clone()),
                support: shield::support(),
                // İlk sayfa çizilene kadar gizli kal; settle_shield gerçek durumu uygular.
                want: Mutex::new(true),
                imported: Mutex::default(),
                pane: Mutex::default(),
                update: Mutex::default(),
                guard: Mutex::default(),
                used: Mutex::new(Instant::now()),
            });
            let handle = app.handle();
            reapply_shield(handle);
            apply_theme(handle, &settings.theme);
            if settings.always_on_top {
                main_window(handle)?.set_always_on_top(true)?;
            }
            if let Err(e) = bind_shortcut(handle, &settings.shortcut) {
                eprintln!("{e}");
            }
            watch_idle(handle.clone());
            import_paths(handle, std::env::args_os().skip(1).map(Into::into));
            Ok(())
        })
        .on_window_event(|window, event| {
            let app = window.app_handle();
            let is_main = window.label() == "main";
            match event {
                WindowEvent::Focused(focused) => {
                    // Bazı sistemler gizlenip gösterilen pencerede korumayı düşürebiliyor.
                    if *focused {
                        reapply_shield(app);
                    }
                    let _ = app.emit("focus-changed", ());
                }
                WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } if is_main => {
                    pane::place(app);
                }
                // Panede Alt+F4 uygulamayı kapatır; kaydetme sırasını ana pencere yürütür.
                WindowEvent::CloseRequested { api, .. } if !is_main => {
                    api.prevent_close();
                    if let Ok(w) = main_window(app) {
                        let _ = w.close();
                    }
                }
                WindowEvent::Destroyed if is_main => app.exit(0),
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_lang, boot, ready, list_notes, open_note, settle_shield, create_note, move_child, detach_child, save_note, patch_note,
            purge_trash, search_notes, save_category, delete_category, add_image, pick_image,
            export_notes, import_pick, import_data, save_settings, open_link, open_data_folder,
            copy_secret, read_clipboard, app_focused, focus_main, list_categories, get_settings,
            pane::pane_open, pane::pane_current, pane::pane_shown, pane::pane_close, pane::pane_rect,
            guard_shield, vault_state, vault_create, vault_unlock, vault_lock, vault_password, vault_codes, touch,
            update::check_update, update::install_update,
            pane::pane_suspend, pane::pane_focus
        ])
        .build(tauri::generate_context!())
        .expect("Robz Notes başlatılamadı");

    app.run(|_app, _event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Opened { urls } = _event {
            import_paths(_app, urls.into_iter().filter_map(|u| u.to_file_path().ok()));
        }
        #[cfg(not(target_os = "macos"))]
        let _: RunEvent = _event;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_pages_stay_hidden_when_the_window_is_shown() {
        let mut s = Settings::default();
        assert!(s.wants_hidden(false, true) && s.wants_hidden(true, true) && !s.uses_pane(true, true));
        s.shield = false;
        // Panel varsa pencere yayında kalır, yalnızca gizli sayfanın içeriği panelde açılır.
        assert!(!s.wants_hidden(true, true) && s.uses_pane(true, true) && !s.uses_pane(false, true));
        // Panel yoksa gizli sayfada pencerenin tamamı gizlenmeye çalışılır.
        assert!(s.wants_hidden(true, false) && !s.uses_pane(true, false) && !s.wants_hidden(false, false));
    }

    #[test]
    fn old_settings_files_still_load() {
        let s = Settings::load(r#"{"theme":"light"}"#).unwrap();
        assert_eq!(s.theme, "light");
        assert!(s.shield);
        assert!(!Settings::load(r#"{"shield":true,"scope":"page"}"#).unwrap().shield);
        assert!(Settings::load(r#"{"shield":true,"scope":"app"}"#).unwrap().shield);
    }
}
