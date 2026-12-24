//! Notların yerel SQLite deposu. Arayüzden ve işletim sisteminden bağımsızdır.

use crate::{
    lang::t,
    vault::{Key, Opened, Vault},
};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::{SystemTime, UNIX_EPOCH};

pub type Res<T> = Result<T, String>;

const COLORS: [&str; 12] = [
    "red", "orange", "yellow", "lime", "green", "teal", "cyan", "blue", "indigo", "purple", "pink", "gray",
];
const MAX_IMAGE: usize = 25 * 1024 * 1024;
const SNIPPET_CHARS: usize = 140;
const FORMAT: &str = "robznote";
const NOTE_LINK: &str = "robz://note/";
const DAY_MS: i64 = 86_400_000;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn new_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// Hazır bir renk adı ya da `#rrggbb`.
fn is_color(c: &str) -> bool {
    COLORS.contains(&c)
        || (c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()))
}

fn valid_color(c: &Option<String>) -> bool {
    c.as_deref().is_none_or(is_color)
}

#[derive(Serialize, Clone, Debug)]
pub struct Summary {
    pub id: String,
    pub title: String,
    /// Gizli ve kısa açıklaması kapalı sayfalarda hep boştur; içerik listeden sızmasın.
    pub snippet: String,
    pub category: Option<String>,
    pub color: Option<String>,
    pub starred: bool,
    pub pinned: bool,
    /// Alt sayfalar üst sayfanın gizliliğini paylaşır.
    pub hidden: bool,
    /// Kısa açıklama listede hiç gösterilmez; yayınla ilgisi yoktur.
    pub quiet: bool,
    /// Parolayla kilitli; alt sayfalar üst sayfanın kilidini paylaşır.
    pub locked: bool,
    pub created: i64,
    pub updated: i64,
    pub trashed: Option<i64>,
    pub parent: Option<String>,
    pub position: i64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Note {
    #[serde(flatten)]
    pub summary: Summary,
    /// Kilitli sayfanın anahtarı yoksa `null`.
    pub doc: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Category {
    pub id: String,
    pub name: String,
    pub color: Option<String>,
}

/// Tek seferde bir alan değiştirir.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase", tag = "field", content = "value")]
pub enum Patch {
    Category(Option<String>),
    Color(Option<String>),
    Starred(bool),
    Pinned(bool),
    Hidden(bool),
    Quiet(bool),
    Locked(bool),
    Trashed(bool),
}

#[derive(Serialize, Deserialize)]
struct Bundle {
    format: String,
    version: u32,
    notes: Vec<BundleNote>,
    #[serde(default)]
    categories: Vec<Category>,
    #[serde(default)]
    images: Vec<BundleImage>,
    /// Kilitli sayfaların kasaları; açmak için yine parola ya da kurtarma kodu gerekir.
    #[serde(default)]
    vaults: Vec<Vault>,
}

#[derive(Serialize, Deserialize)]
struct BundleNote {
    id: String,
    title: String,
    doc: Value,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    starred: bool,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    quiet: bool,
    #[serde(default)]
    locked: bool,
    #[serde(default)]
    parent: Option<String>,
    #[serde(default)]
    position: i64,
    created: i64,
    updated: i64,
}

#[derive(Serialize, Deserialize)]
struct BundleImage {
    id: String,
    data: String,
    /// Kilitliyse kasasının kimliği ve resmin türü.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    sealed: Option<(String, String)>,
}

/// Türkçe harfleri de eşleyen arama biçimi: "IŞIK", "ışık" ve "isik" aynı olur.
pub fn fold(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            'ı' | 'I' | 'İ' | 'î' | 'Î' => out.push('i'),
            'ş' | 'Ş' => out.push('s'),
            'ğ' | 'Ğ' => out.push('g'),
            'ç' | 'Ç' => out.push('c'),
            'ö' | 'Ö' => out.push('o'),
            'ü' | 'Ü' | 'û' | 'Û' => out.push('u'),
            'â' | 'Â' => out.push('a'),
            '\u{307}' => {}
            c => out.extend(c.to_lowercase()),
        }
    }
    out
}

/// Belgedeki düz metin. "secret" işaretli metin dahil edilmez.
pub fn doc_text(doc: &Value) -> String {
    fn walk(n: &Value, out: &mut String) {
        match n["type"].as_str() {
            Some("text") => {
                let secret = n["marks"]
                    .as_array()
                    .is_some_and(|m| m.iter().any(|m| m["type"] == "secret"));
                out.push_str(if secret { "••••" } else { n["text"].as_str().unwrap_or("") });
                return;
            }
            Some("hardBreak") => {
                out.push('\n');
                return;
            }
            _ => {}
        }
        if let Some(children) = n["content"].as_array() {
            children.iter().for_each(|c| walk(c, out));
            let block = !matches!(n["type"].as_str(), Some("doc"));
            if block && !out.ends_with('\n') {
                out.push('\n');
            }
        }
    }
    let mut out = String::new();
    walk(doc, &mut out);
    out.trim().to_string()
}

fn visit(n: &mut Value, f: &mut impl FnMut(&mut Value)) {
    f(n);
    if let Some(children) = n.get_mut("content").and_then(Value::as_array_mut) {
        children.iter_mut().for_each(|c| visit(c, f));
    }
}

fn image_ids(doc: &Value, out: &mut HashSet<String>) {
    if doc["type"] == "image" {
        if let Some(id) = doc["attrs"]["asset"].as_str() {
            out.insert(id.to_string());
        }
    }
    if let Some(children) = doc["content"].as_array() {
        children.iter().for_each(|c| image_ids(c, out));
    }
}

/// Kilitli içerik `{"type":"sealed"}` olarak saklanır. Resim kimlikleri açıkta kalır ki temizlik onları silmesin.
const SEALED: &str = "sealed";

fn seal_doc(vault: &str, key: &Key, doc: &Value) -> Res<Value> {
    let mut images = HashSet::new();
    image_ids(doc, &mut images);
    let data = key.seal(doc.to_string().as_bytes()).ok_or(LOCK_FAILED)?;
    let images: Vec<Value> = images.iter().map(|id| json!({"type":"image","attrs":{"asset":id}})).collect();
    Ok(json!({"type": SEALED, "vault": vault, "data": B64.encode(data), "content": images}))
}

const LOCK_FAILED: &str = "encryption failed";

/// Arayüzün tanıdığı işaret: sayfa için önce kasa açılmalı.
pub const NEEDS_UNLOCK: &str = "locked";

const MIMES: [&str; 4] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const MIN_PASSWORD: usize = 8;

fn check_password(p: &str) -> Res<()> {
    if p.chars().count() < MIN_PASSWORD {
        return Err(t("Parola en az 8 karakter olmalı.", "The password needs at least 8 characters.").into());
    }
    Ok(())
}

fn image_mime(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.len() > 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

const SELECT: &str = "SELECT n.id, n.title, substr(n.body, 1, 400), n.category, n.color, n.starred, n.pinned,
    max(n.hidden, coalesce(p.hidden, 0)), n.created, n.updated, n.trashed,
    max(n.quiet, coalesce(p.quiet, 0)), n.parent, n.position, max(n.locked, coalesce(p.locked, 0))
    FROM notes n LEFT JOIN notes p ON p.id = n.parent";

fn summary(r: &Row) -> rusqlite::Result<Summary> {
    let hidden: bool = r.get(7)?;
    let body: String = r.get(2)?;
    let quiet: bool = r.get(11)?;
    let snippet = if hidden || quiet {
        String::new()
    } else {
        let words: Vec<&str> = body.split_whitespace().collect();
        words.join(" ").chars().take(SNIPPET_CHARS).collect()
    };
    Ok(Summary {
        id: r.get(0)?,
        title: r.get(1)?,
        snippet,
        category: r.get(3)?,
        color: r.get(4)?,
        starred: r.get(5)?,
        pinned: r.get(6)?,
        hidden,
        quiet,
        locked: r.get(14)?,
        parent: r.get(12)?,
        position: r.get(13)?,
        created: r.get(8)?,
        updated: r.get(9)?,
        trashed: r.get(10)?,
    })
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultState {
    pub exists: bool,
    pub unlocked: bool,
    pub codes_left: usize,
    /// Kurtarma koduyla açıldı; yeni parola seçilene kadar eskisi sorulmaz.
    pub recovered: bool,
}

pub struct Store {
    db: Connection,
    /// Açık kasaların anahtarları. Kilitlenince bellekten silinir.
    keys: HashMap<String, Key>,
    recovered: bool,
}

impl Store {
    pub fn open(db: Connection) -> Res<Self> {
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA secure_delete = ON;
             -- Çözülen sayfalar bellekte tutulur (en çok 128 MB, not kadar yer kaplar); arama her tuşta
             -- bütün dosyanın şifresini yeniden çözmez.
             PRAGMA cache_size = -131072;
             CREATE TABLE IF NOT EXISTS categories (
               id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, created INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS notes (
               id TEXT PRIMARY KEY,
               title TEXT NOT NULL DEFAULT '',
               doc TEXT NOT NULL,
               body TEXT NOT NULL DEFAULT '',
               search TEXT NOT NULL DEFAULT '',
               category TEXT REFERENCES categories(id) ON DELETE SET NULL,
               color TEXT,
               starred INTEGER NOT NULL DEFAULT 0,
               pinned INTEGER NOT NULL DEFAULT 0,
               hidden INTEGER NOT NULL DEFAULT 0,
               created INTEGER NOT NULL,
               updated INTEGER NOT NULL,
               trashed INTEGER
             );
             CREATE INDEX IF NOT EXISTS notes_updated ON notes(updated DESC);
             CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
             CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, json TEXT NOT NULL);
             CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )
        .map_err(err)?;
        let store = Self { db, keys: HashMap::new(), recovered: false };
        store.add_column("notes", "locked", "INTEGER NOT NULL DEFAULT 0")?;
        store.add_column("images", "sealed", "TEXT")?;
        store.add_column("notes", "parent", "TEXT REFERENCES notes(id) ON DELETE CASCADE")?;
        store.add_column("notes", "position", "INTEGER NOT NULL DEFAULT 0")?;
        store.add_column("notes", "quiet", "INTEGER NOT NULL DEFAULT 0")?;
        store
            .db
            .execute_batch("CREATE INDEX IF NOT EXISTS notes_parent ON notes(parent)")
            .map_err(err)?;
        Ok(store)
    }

    /// 0.1.0 öncesi veritabanlarını yeni sütunlarla tamamlar.
    fn add_column(&self, table: &str, name: &str, kind: &str) -> Res<()> {
        let exists: bool = self
            .db
            .query_row("SELECT count(*) FROM pragma_table_info(?1) WHERE name = ?2", [table, name], |r| r.get(0))
            .map_err(err)?;
        if !exists {
            self.db
                .execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {name} {kind}"))
                .map_err(err)?;
        }
        Ok(())
    }

    pub fn kv_get(&self, key: &str) -> Res<Option<String>> {
        self.db
            .query_row("SELECT value FROM kv WHERE key = ?1", [key], |r| r.get(0))
            .optional()
            .map_err(err)
    }

    pub fn kv_set(&self, key: &str, value: &str) -> Res<()> {
        self.db
            .execute(
                "INSERT INTO kv VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = ?2",
                [key, value],
            )
            .map(drop)
            .map_err(err)
    }

    pub fn list(&self) -> Res<Vec<Summary>> {
        let mut q = self
            .db
            .prepare_cached(&format!("{SELECT} ORDER BY n.updated DESC"))
            .map_err(err)?;
        let rows = q.query_map([], summary).map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    pub fn summary(&self, id: &str) -> Res<Summary> {
        self.db
            .query_row(&format!("{SELECT} WHERE n.id = ?1"), [id], summary)
            .optional()
            .map_err(err)?
            .ok_or_else(|| t("Sayfa bulunamadı.", "Page not found.").into())
    }

    pub fn get(&self, id: &str) -> Res<Note> {
        let summary = self.summary(id)?;
        let doc: String = self
            .db
            .query_row("SELECT doc FROM notes WHERE id = ?1", [id], |r| r.get(0))
            .map_err(err)?;
        let doc = self.unseal_doc(serde_json::from_str(&doc).map_err(err)?)?;
        Ok(Note { summary, doc })
    }

    // ---- Kilitli sayfalar ----

    /// Anahtarı olmayan kilitli içerik `null` olur; bozuk içerik hatadır.
    fn unseal_doc(&self, doc: Value) -> Res<Value> {
        if doc["type"] != SEALED {
            return Ok(doc);
        }
        let Some(key) = doc["vault"].as_str().and_then(|v| self.keys.get(v)) else { return Ok(Value::Null) };
        let data = B64.decode(doc["data"].as_str().unwrap_or("")).map_err(err)?;
        let plain = key.open(&data).ok_or(t("Kilitli sayfanın içeriği bozulmuş.", "The locked page's content is damaged."))?;
        serde_json::from_slice(&plain).map_err(err)
    }

    /// Yeni içeriğin mühürleneceği kasa: kullanıcının kendi kasası.
    fn main_vault(&self) -> Res<Option<Vault>> {
        let Some(id) = self.kv_get("vault")? else { return Ok(None) };
        self.vault(&id)
    }

    fn vault(&self, id: &str) -> Res<Option<Vault>> {
        let text: Option<String> = self
            .db
            .query_row("SELECT json FROM vaults WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .map_err(err)?;
        text.map(|j| serde_json::from_str(&j).map_err(err)).transpose()
    }

    fn vaults(&self) -> Res<Vec<Vault>> {
        let mut q = self.db.prepare("SELECT json FROM vaults").map_err(err)?;
        let rows = q.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
        rows.map(|j| serde_json::from_str(&j.map_err(err)?).map_err(err)).collect()
    }

    fn put_vault(&self, v: &Vault) -> Res<()> {
        self.db
            .execute(
                "INSERT INTO vaults VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET json = ?2",
                [&v.id, &serde_json::to_string(v).map_err(err)?],
            )
            .map(drop)
            .map_err(err)
    }

    fn main_key(&self) -> Res<(Vault, Key)> {
        let vault = self.main_vault()?.ok_or(NEEDS_UNLOCK)?;
        let key = self.keys.get(&vault.id).cloned().ok_or(NEEDS_UNLOCK)?;
        Ok((vault, key))
    }

    pub fn vault_state(&self) -> Res<VaultState> {
        let main = self.main_vault()?;
        Ok(VaultState {
            exists: main.is_some(),
            unlocked: main.as_ref().is_some_and(|v| self.keys.contains_key(&v.id)),
            codes_left: main.map_or(0, |v| v.codes_left()),
            recovered: self.recovered,
        })
    }

    /// Kasayı kurar ve yalnızca bir kez gösterilecek kurtarma kodlarını döndürür.
    pub fn create_vault(&mut self, password: &str) -> Res<Vec<String>> {
        if self.main_vault()?.is_some() {
            return Err(t("Kilit parolası zaten var.", "There is already a lock password.").into());
        }
        check_password(password)?;
        let (vault, key, codes) = Vault::create(password).ok_or(LOCK_FAILED)?;
        self.put_vault(&vault)?;
        self.kv_set("vault", &vault.id)?;
        self.keys.insert(vault.id, key);
        Ok(codes)
    }

    /// Parola ya da kurtarma kodu. İçe aktarılan yedeklerin kasaları da aynı kutudan açılır.
    pub fn unlock(&mut self, secret: &str) -> Res<VaultState> {
        let main = self.kv_get("vault")?;
        let mut opened = false;
        for mut v in self.vaults()? {
            if self.keys.contains_key(&v.id) {
                continue;
            }
            let Some((key, how)) = v.open(secret) else { continue };
            opened = true;
            let is_main = main.as_ref() == Some(&v.id);
            if how == Opened::ByCode {
                self.put_vault(&v)?;
                self.recovered |= is_main;
            }
            self.keys.insert(v.id, key);
        }
        if !opened {
            return Err(t("Parola ya da kurtarma kodu yanlış.", "Wrong password or recovery code.").into());
        }
        self.vault_state()
    }

    pub fn any_open(&self) -> bool {
        !self.keys.is_empty()
    }

    pub fn lock(&mut self) {
        self.keys.clear();
        self.recovered = false;
    }

    /// Kurtarma koduyla açılmadıysa eski parola doğrulanır.
    fn confirm(&self, vault: &Vault, password: &str) -> Res<()> {
        match vault.clone().open(password) {
            Some((_, Opened::ByPassword)) => Ok(()),
            _ => Err(t("Parola yanlış.", "Wrong password.").into()),
        }
    }

    pub fn change_password(&mut self, old: &str, new: &str) -> Res<()> {
        let (mut vault, key) = self.main_key()?;
        check_password(new)?;
        if !self.recovered {
            self.confirm(&vault, old)?;
        }
        vault.set_password(&key, new).ok_or(LOCK_FAILED)?;
        self.put_vault(&vault)?;
        self.recovered = false;
        Ok(())
    }

    /// Eski kodların tümü geçersiz olur.
    pub fn renew_codes(&mut self, password: &str) -> Res<Vec<String>> {
        let (mut vault, key) = self.main_key()?;
        self.confirm(&vault, password)?;
        let codes = vault.renew_codes(&key).ok_or(LOCK_FAILED)?;
        self.put_vault(&vault)?;
        Ok(codes)
    }

    fn root_locked(&self, id: &str) -> Res<bool> {
        self.db
            .query_row("SELECT locked FROM notes WHERE id = ?1", [self.root_of(id)?], |r| r.get(0))
            .map_err(err)
    }

    /// Sayfayı alt sayfalarıyla kilitler ya da kilidini kaldırır. Yarıda kalırsa hiçbiri değişmez.
    fn set_locked(&self, id: &str, locked: bool) -> Res<()> {
        self.main_key()?;
        let root = self.root_of(id)?;
        let mut q = self.db.prepare("SELECT id FROM notes WHERE id = ?1 OR parent = ?1").map_err(err)?;
        let ids: Vec<String> = q.query_map([&root], |r| r.get(0)).and_then(Iterator::collect).map_err(err)?;
        let tx = self.db.unchecked_transaction().map_err(err)?;
        // Ayrı ayrı kilitlenmiş alt sayfa kalmasın; kilit üst sayfadadır.
        tx.execute("UPDATE notes SET locked = (id = ?1 AND ?2) WHERE id = ?1 OR parent = ?1", params![root, locked])
            .map_err(err)?;
        for id in ids {
            let Note { summary, doc } = self.get(&id)?;
            if doc.is_null() {
                return Err(NEEDS_UNLOCK.into());
            }
            self.write_doc(&id, &summary.title, &doc, locked)?;
        }
        tx.commit().map_err(err)
    }

    /// İçeriği kilit durumuna göre açık ya da mühürlü yazar.
    fn write_doc(&self, id: &str, title: &str, doc: &Value, locked: bool) -> Res<()> {
        let (stored, body) = if locked {
            let (vault, key) = self.main_key()?;
            (seal_doc(&vault.id, &key, doc)?, String::new())
        } else {
            (doc.clone(), doc_text(doc))
        };
        self.db
            .prepare_cached("UPDATE notes SET title = ?2, doc = ?3, body = ?4, search = ?5 WHERE id = ?1")
            .and_then(|mut q| q.execute(params![id, title, stored.to_string(), body, fold(&format!("{title}\n{body}"))]))
            .map_err(err)?;
        self.settle_images(doc, locked)
    }

    /// Yalnızca kilitli sayfalarda kullanılan resimler mühürlenir; açık bir sayfada da duran resim açık kalır.
    fn settle_images(&self, doc: &Value, locked: bool) -> Res<()> {
        let mut ids = HashSet::new();
        image_ids(doc, &mut ids);
        for id in ids {
            let sealed: Option<Option<String>> = self
                .db
                .query_row("SELECT sealed FROM images WHERE id = ?1", [&id], |r| r.get(0))
                .optional()
                .map_err(err)?;
            let Some(sealed) = sealed else { continue };
            if locked && sealed.is_none() {
                let shared: bool = self
                    .db
                    .query_row(
                        "SELECT count(*) FROM notes WHERE instr(doc, ?1) > 0 AND json_extract(doc, '$.type') <> 'sealed'",
                        [&id],
                        |r| r.get(0),
                    )
                    .map_err(err)?;
                if shared {
                    continue;
                }
                let (vault, key) = self.main_key()?;
                let Some((_, data)) = self.image(&id)? else { continue };
                let data = key.seal(&data).ok_or(LOCK_FAILED)?;
                self.db
                    .execute("UPDATE images SET data = ?2, sealed = ?3 WHERE id = ?1", params![id, data, vault.id])
                    .map_err(err)?;
            } else if !locked && sealed.is_some() {
                let Some((_, data)) = self.image(&id)? else { continue };
                self.db
                    .execute("UPDATE images SET data = ?2, sealed = NULL WHERE id = ?1", params![id, data])
                    .map_err(err)?;
            }
        }
        Ok(())
    }

    pub fn is_hidden(&self, id: &str) -> Res<bool> {
        self.db
            .query_row(
                "SELECT max(n.hidden, coalesce(p.hidden, 0)) FROM notes n LEFT JOIN notes p ON p.id = n.parent WHERE n.id = ?1",
                [id],
                |r| r.get(0),
            )
            .optional()
            .map(|h| h.unwrap_or(false))
            .map_err(err)
    }

    pub fn create(&self, title: &str, doc: &Value, category: Option<String>) -> Res<Summary> {
        let id = new_id();
        let t = now();
        self.db
            .execute(
                "INSERT INTO notes (id, title, doc, category, created, updated) VALUES (?1, ?2, '{}', ?3, ?4, ?4)",
                params![id, title, category, t],
            )
            .map_err(err)?;
        self.save(&id, title, doc)
    }

    /// Üst sayfanın sonuna boş bir alt sayfa ekler. Tek düzey vardır: alt sayfanın altı üst sayfaya eklenir.
    pub fn create_child(&self, of: &str, doc: &Value) -> Res<Summary> {
        let root = self.root_of(of)?;
        let locked = self.root_locked(&root)?;
        if locked {
            self.main_key()?;
        }
        let child = self.create("", doc, None)?;
        self.db
            .execute(
                "UPDATE notes SET parent = ?2,
                 position = (SELECT coalesce(max(position), 0) + 1 FROM notes WHERE parent = ?2) WHERE id = ?1",
                [&child.id, &root],
            )
            .map_err(err)?;
        if locked {
            self.write_doc(&child.id, "", doc, true)?;
        }
        self.summary(&child.id)
    }

    fn root_of(&self, id: &str) -> Res<String> {
        self.db
            .query_row("SELECT coalesce(parent, id) FROM notes WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .map_err(err)?
            .ok_or_else(|| t("Sayfa bulunamadı.", "Page not found.").into())
    }

    /// Alt sayfayı yanındakiyle yer değiştirir.
    pub fn move_child(&self, id: &str, right: bool) -> Res<()> {
        let root = self.root_of(id)?;
        let mut q = self
            .db
            .prepare("SELECT id FROM notes WHERE parent = ?1 AND trashed IS NULL ORDER BY position, created")
            .map_err(err)?;
        let mut ids: Vec<String> = q
            .query_map([&root], |r| r.get(0))
            .and_then(Iterator::collect)
            .map_err(err)?;
        let Some(i) = ids.iter().position(|x| x == id) else { return Ok(()) };
        let j = if right { i + 1 } else { i.wrapping_sub(1) };
        if j >= ids.len() {
            return Ok(());
        }
        ids.swap(i, j);
        for (n, id) in ids.iter().enumerate() {
            self.db
                .execute("UPDATE notes SET position = ?2 WHERE id = ?1", params![id, n as i64 + 1])
                .map_err(err)?;
        }
        Ok(())
    }

    /// Alt sayfayı kendi başına bir sayfa yapar; gizliliğini ve kategorisini üst sayfadan alır.
    pub fn detach(&self, id: &str) -> Res<Summary> {
        self.db
            .execute(
                "UPDATE notes SET (hidden, quiet, locked, category) =
                   (SELECT max(p.hidden, notes.hidden), max(p.quiet, notes.quiet), max(p.locked, notes.locked), p.category FROM notes p WHERE p.id = notes.parent),
                   parent = NULL, position = 0
                 WHERE id = ?1 AND parent IS NOT NULL",
                [id],
            )
            .map_err(err)?;
        self.summary(id)
    }

    /// İçerik değişmediyse düzenlenme tarihine dokunmaz.
    pub fn save(&self, id: &str, title: &str, doc: &Value) -> Res<Summary> {
        let old = self.get(id)?;
        if old.doc.is_null() {
            return Err(NEEDS_UNLOCK.into());
        }
        if old.summary.title == title && old.doc == *doc {
            return Ok(old.summary);
        }
        let tx = self.db.unchecked_transaction().map_err(err)?;
        self.write_doc(id, title, doc, old.summary.locked)?;
        tx.execute("UPDATE notes SET updated = ?2 WHERE id = ?1", params![id, now()]).map_err(err)?;
        tx.commit().map_err(err)?;
        self.summary(id)
    }

    pub fn patch(&self, id: &str, patch: &Patch) -> Res<Summary> {
        let r = match patch {
            Patch::Category(v) => self.db.execute("UPDATE notes SET category = ?2 WHERE id = ?1", params![id, v]),
            Patch::Color(v) => {
                if !valid_color(v) {
                    return Err(t("Bilinmeyen renk.", "Unknown color.").into());
                }
                self.db.execute("UPDATE notes SET color = ?2 WHERE id = ?1", params![id, v])
            }
            Patch::Starred(v) => self.db.execute("UPDATE notes SET starred = ?2 WHERE id = ?1", params![id, v]),
            Patch::Pinned(v) => self.db.execute("UPDATE notes SET pinned = ?2 WHERE id = ?1", params![id, v]),
            Patch::Hidden(v) => self
                .db
                .execute("UPDATE notes SET hidden = ?2 WHERE id = ?1", params![self.root_of(id)?, v]),
            Patch::Quiet(v) => self
                .db
                .execute("UPDATE notes SET quiet = ?2 WHERE id = ?1", params![self.root_of(id)?, v]),
            Patch::Locked(v) => {
                self.set_locked(id, *v)?;
                Ok(0)
            }
            Patch::Trashed(v) => {
                // Üst sayfası çöpteyken geri alınan alt sayfa kendi başına bir sayfa olur.
                let orphan = !v && self.summary(&self.root_of(id)?)?.trashed.is_some() && self.root_of(id)? != id;
                if orphan {
                    self.detach(id)?;
                }
                self.db
                    .execute("UPDATE notes SET trashed = ?2 WHERE id = ?1", params![id, v.then(now)])
            }
        };
        r.map_err(err)?;
        self.summary(id)
    }

    /// Yalnızca çöpteki sayfaları kalıcı siler. `id` boşsa çöpün tamamını boşaltır.
    pub fn purge(&self, id: Option<&str>) -> Res<()> {
        self.db
            .execute("DELETE FROM notes WHERE trashed IS NOT NULL AND (?1 IS NULL OR id = ?1)", [id])
            .map_err(err)?;
        self.sweep_images()
    }

    pub fn purge_older_than(&self, days: u32) -> Res<()> {
        self.db
            .execute("DELETE FROM notes WHERE trashed < ?1", [now() - i64::from(days) * DAY_MS])
            .map(drop)
            .map_err(err)
    }

    /// Hiçbir sayfada kullanılmayan resimleri siler.
    pub fn sweep_images(&self) -> Res<()> {
        let mut q = self.db.prepare("SELECT id FROM images").map_err(err)?;
        let all: Vec<String> = q
            .query_map([], |r| r.get(0))
            .and_then(Iterator::collect)
            .map_err(err)?;
        if all.is_empty() {
            return Ok(());
        }
        let mut used = HashSet::new();
        let mut q = self
            .db
            .prepare("SELECT doc FROM notes WHERE instr(doc, '\"asset\"') > 0")
            .map_err(err)?;
        let docs = q.query_map([], |r| r.get::<_, String>(0)).map_err(err)?;
        for doc in docs {
            image_ids(&serde_json::from_str(&doc.map_err(err)?).map_err(err)?, &mut used);
        }
        for id in all.iter().filter(|id| !used.contains(*id)) {
            self.db.execute("DELETE FROM images WHERE id = ?1", [id]).map_err(err)?;
        }
        Ok(())
    }

    pub fn search(&self, query: &str) -> Res<Vec<String>> {
        let folded = fold(query);
        let words: Vec<&str> = folded.split_whitespace().collect();
        if words.is_empty() {
            return Ok(vec![]);
        }
        let cond = vec!["instr(search, ?) > 0"; words.len()].join(" AND ");
        let mut q = self
            .db
            .prepare_cached(&format!("SELECT id FROM notes WHERE {cond} ORDER BY updated DESC"))
            .map_err(err)?;
        let rows = q
            .query_map(rusqlite::params_from_iter(words), |r| r.get(0))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    pub fn categories(&self) -> Res<Vec<Category>> {
        let mut q = self
            .db
            .prepare("SELECT id, name, color FROM categories ORDER BY created")
            .map_err(err)?;
        let rows = q
            .query_map([], |r| Ok(Category { id: r.get(0)?, name: r.get(1)?, color: r.get(2)? }))
            .map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)
    }

    /// `id` yoksa yeni kategori açar.
    pub fn save_category(&self, id: Option<String>, name: &str, color: Option<String>) -> Res<Category> {
        let name = name.trim().to_string();
        if name.is_empty() {
            return Err(t("Kategoriye bir ad yaz.", "Give the category a name.").into());
        }
        if !valid_color(&color) {
            return Err(t("Bilinmeyen renk.", "Unknown color.").into());
        }
        let id = id.unwrap_or_else(new_id);
        self.db
            .execute(
                "INSERT INTO categories VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(id) DO UPDATE SET name = ?2, color = ?3",
                params![id, name, color, now()],
            )
            .map_err(err)?;
        Ok(Category { id, name, color })
    }

    pub fn delete_category(&self, id: &str) -> Res<()> {
        self.db
            .execute("DELETE FROM categories WHERE id = ?1", [id])
            .map(drop)
            .map_err(err)
    }

    pub fn add_image(&self, data: &[u8]) -> Res<String> {
        let id = new_id();
        self.insert_image(&id, data)?;
        Ok(id)
    }

    fn insert_image(&self, id: &str, data: &[u8]) -> Res<()> {
        if data.len() > MAX_IMAGE {
            return Err(t("Resim 25 MB'tan büyük. Daha küçük bir resim seç.", "The image is larger than 25 MB. Choose a smaller one.").into());
        }
        let mime = image_mime(data).ok_or(t("Bu dosya eklenemiyor. PNG, JPEG, GIF veya WebP seç.", "This file can't be added. Choose a PNG, JPEG, GIF or WebP."))?;
        self.db
            .execute("INSERT INTO images (id, mime, data) VALUES (?1, ?2, ?3)", params![id, mime, data])
            .map_err(err)?;
        Ok(())
    }

    /// Paketteki kimlik burada kullanılabilir mi?
    fn is_free(&self, table: &str, id: &str) -> Res<bool> {
        if uuid::Uuid::parse_str(id).map(|u| u.to_string()).ok().as_deref() != Some(id) {
            return Ok(false);
        }
        self.db
            .query_row(&format!("SELECT count(*) = 0 FROM {table} WHERE id = ?1"), [id], |r| r.get(0))
            .map_err(err)
    }

    pub fn image(&self, id: &str) -> Res<Option<(String, Vec<u8>)>> {
        let found: Option<(String, Vec<u8>, Option<String>)> = self
            .db
            .query_row("SELECT mime, data, sealed FROM images WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()
            .map_err(err)?;
        Ok(found.and_then(|(mime, data, sealed)| match sealed {
            None => Some((mime, data)),
            Some(vault) => Some((mime, self.keys.get(&vault)?.open(&data)?.to_vec())),
        }))
    }

    /// Verilen sayfaları alt sayfalarıyla paketler. `ids` boşsa çöp dışındaki her şeyi alır.
    /// Yedekte kilitli sayfalar kilitli kalır; tek tek paylaşılan sayfa ise açılmış olarak gider.
    pub fn export(&self, ids: Option<&[String]>) -> Res<Vec<u8>> {
        let backup = ids.is_none();
        let mut all = self.list()?;
        all.sort_by_key(|n| (n.parent.is_some(), n.position));
        let trashed: HashSet<String> = all.iter().filter(|n| n.trashed.is_some()).map(|n| n.id.clone()).collect();
        all.retain(|n| {
            let parent = n.parent.as_deref();
            match ids {
                Some(ids) => ids.contains(&n.id) || (n.trashed.is_none() && ids.iter().any(|i| parent == Some(i))),
                None => n.trashed.is_none() && parent.is_none_or(|p| !trashed.contains(p)),
            }
        });
        let ids: Vec<String> = all.into_iter().map(|n| n.id).collect();
        let (mut notes, mut used_images, mut used_cats) = (vec![], HashSet::new(), HashSet::new());
        for id in &ids {
            let (s, doc) = if backup {
                let raw: String =
                    self.db.query_row("SELECT doc FROM notes WHERE id = ?1", [id], |r| r.get(0)).map_err(err)?;
                (self.summary(id)?, serde_json::from_str(&raw).map_err(err)?)
            } else {
                let n = self.get(id)?;
                (n.summary, n.doc)
            };
            if doc.is_null() {
                return Err(NEEDS_UNLOCK.into());
            }
            image_ids(&doc, &mut used_images);
            used_cats.extend(s.category.clone());
            notes.push(BundleNote {
                id: s.id,
                title: s.title,
                doc,
                category: s.category,
                color: s.color,
                starred: s.starred,
                pinned: s.pinned,
                hidden: s.hidden,
                quiet: s.quiet,
                locked: backup && s.locked,
                parent: s.parent.filter(|p| ids.contains(p)),
                position: s.position,
                created: s.created,
                updated: s.updated,
            });
        }
        let mut images = vec![];
        for id in used_images {
            let sealed: Option<(String, Vec<u8>, String)> = self
                .db
                .query_row("SELECT sealed, data, mime FROM images WHERE id = ?1 AND sealed IS NOT NULL", [&id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })
                .optional()
                .map_err(err)?;
            if let Some((vault, data, mime)) = sealed.filter(|_| backup) {
                images.push(BundleImage { id, data: B64.encode(data), sealed: Some((vault, mime)) });
            } else if let Some((_, data)) = self.image(&id)? {
                images.push(BundleImage { id, data: B64.encode(data), sealed: None });
            }
        }
        let mut categories = self.categories()?;
        categories.retain(|c| used_cats.contains(&c.id));
        let vaults = if notes.iter().any(|n| n.doc["type"] == SEALED) { self.vaults()? } else { vec![] };
        // Eski sürümler kilitli sayfayı tanımaz; onu bozuk göstermek yerine güncelleme istesinler.
        let version = if vaults.is_empty() { 1 } else { 2 };
        serde_json::to_vec(&Bundle { format: FORMAT.into(), version, notes, categories, images, vaults }).map_err(err)
    }

    /// Paketi ekler; mevcut sayfaların üzerine asla yazmaz. Kimliği burada kullanılan sayfa yeni kimlik alır.
    pub fn import(&mut self, data: &[u8]) -> Res<Vec<String>> {
        let bundle: Bundle =
            serde_json::from_slice(data).map_err(|_| t("Bu dosya bir Robz Notes sayfası değil.", "This file isn't a Robz Notes page."))?;
        if bundle.format != FORMAT {
            return Err(t("Bu dosya bir Robz Notes sayfası değil.", "This file isn't a Robz Notes page.").into());
        }
        if !(1..=2).contains(&bundle.version) {
            return Err(t("Bu dosya daha yeni bir Robz Notes sürümüyle kaydedilmiş. Uygulamayı güncelle.", "This file was saved with a newer version of Robz Notes. Update the app.").into());
        }
        if bundle.notes.iter().any(|n| n.doc["type"] != "doc" && !bundle.vaults.iter().any(|v| n.doc["type"] == SEALED && n.doc["vault"] == v.id.as_str())) {
            return Err(t("Dosyadaki bir sayfa okunamadı. Hiçbir şey eklenmedi.", "A page in the file couldn't be read. Nothing was added.").into());
        }

        self.db.execute_batch("BEGIN").map_err(err)?;
        let result = self.import_rows(bundle);
        self.db
            .execute_batch(if result.is_ok() { "COMMIT" } else { "ROLLBACK" })
            .map_err(err)?;
        result
    }

    fn import_rows(&self, bundle: Bundle) -> Res<Vec<String>> {
        for v in &bundle.vaults {
            // Aynı kasa zaten varsa buradaki daha günceldir; yedekteki eski parola geri gelmesin.
            if self.vault(&v.id)?.is_none() {
                self.put_vault(v)?;
            }
        }
        if let (None, Some(v)) = (self.kv_get("vault")?, bundle.vaults.first()) {
            self.kv_set("vault", &v.id)?;
        }
        // Kilitli içeriğin içindeki kimlikler değiştirilemez; bu yüzden boştaysa eski kimlik korunur.
        let mut image_map = HashMap::new();
        for img in bundle.images {
            let data = B64.decode(&img.data).map_err(|_| t("Dosyadaki bir resim bozuk. Hiçbir şey eklenmedi.", "An image in the file is damaged. Nothing was added."))?;
            let id = if self.is_free("images", &img.id)? { img.id.clone() } else { new_id() };
            match &img.sealed {
                Some((vault, mime)) if MIMES.contains(&mime.as_str()) && data.len() <= MAX_IMAGE + 64 => {
                    self.db
                        .execute("INSERT OR IGNORE INTO images (id, mime, data, sealed) VALUES (?1, ?2, ?3, ?4)", params![img.id, mime, data, vault])
                        .map_err(err)?;
                    image_map.insert(img.id.clone(), img.id);
                }
                Some(_) => return Err(t("Dosyadaki bir resim bozuk. Hiçbir şey eklenmedi.", "An image in the file is damaged. Nothing was added.").into()),
                None => {
                    self.insert_image(&id, &data)?;
                    image_map.insert(img.id, id);
                }
            }
        }
        let mut cat_map = HashMap::new();
        let existing = self.categories()?;
        for c in bundle.categories {
            let id = match existing.iter().find(|e| fold(&e.name) == fold(c.name.trim())) {
                Some(e) => e.id.clone(),
                None => self.save_category(None, &c.name, c.color.filter(|c| is_color(c)))?.id,
            };
            cat_map.insert(c.id, id);
        }
        let mut note_map = HashMap::new();
        for n in &bundle.notes {
            let id = if self.is_free("notes", &n.id)? { n.id.clone() } else { new_id() };
            note_map.insert(n.id.clone(), id);
        }

        let (mut added, mut links) = (vec![], vec![]);
        for mut n in bundle.notes {
            visit(&mut n.doc, &mut |node| {
                if node["type"] == "image" {
                    let new = node["attrs"]["asset"].as_str().and_then(|id| image_map.get(id)).cloned();
                    if let Some(attrs) = node.get_mut("attrs").and_then(Value::as_object_mut) {
                        attrs.insert("asset".into(), json!(new));
                    }
                }
                for mark in node.get_mut("marks").and_then(Value::as_array_mut).into_iter().flatten() {
                    let new = mark["attrs"]["href"]
                        .as_str()
                        .and_then(|h| h.strip_prefix(NOTE_LINK))
                        .and_then(|id| note_map.get(id))
                        .map(|id| format!("{NOTE_LINK}{id}"));
                    if let Some(new) = new {
                        mark["attrs"]["href"] = json!(new);
                    }
                }
            });
            let id = note_map[&n.id].clone();
            let sealed = n.doc["type"] == SEALED;
            let body = if sealed { String::new() } else { doc_text(&n.doc) };
            self.db
                .execute(
                    "INSERT INTO notes (id, title, doc, body, search, category, color, starred, pinned, hidden, created, updated, quiet, position, locked)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
                    params![
                        id,
                        n.title,
                        n.doc.to_string(),
                        body,
                        fold(&format!("{}\n{body}", n.title)),
                        n.category.and_then(|c| cat_map.get(&c).cloned()),
                        n.color.filter(|c| is_color(c)),
                        n.starred,
                        n.pinned,
                        n.hidden,
                        n.created,
                        n.updated,
                        n.quiet,
                        n.position,
                        sealed
                    ],
                )
                .map_err(err)?;
            if let Some(parent) = n.parent.and_then(|p| note_map.get(&p)).filter(|p| **p != id) {
                links.push((id.clone(), parent.clone()));
            }
            added.push(id);
        }
        // Tek düzey: üst sayfa olarak yalnızca kendisi alt sayfa olmayanlar kabul edilir.
        for (id, parent) in links.iter().filter(|(_, p)| !links.iter().any(|(child, _)| child == p)) {
            self.db
                .execute("UPDATE notes SET parent = ?2 WHERE id = ?1", [id, parent])
                .map_err(err)?;
        }
        Ok(added)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\nrest";

    fn store() -> Store {
        Store::open(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn doc(text: &str) -> Value {
        json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":text}]}]})
    }

    fn image_doc(text: &str, asset: &str) -> Value {
        json!({"type":"doc","content":[
            {"type":"paragraph","content":[{"type":"text","text":text}]},
            {"type":"image","attrs":{"asset":asset}}]})
    }

    fn raw(s: &Store) -> String {
        let mut q = s.db.prepare("SELECT title || doc || body || search FROM notes UNION ALL SELECT hex(data) FROM images").unwrap();
        let rows = q.query_map([], |r| r.get::<_, String>(0)).unwrap();
        rows.map(Result::unwrap).collect()
    }

    #[test]
    fn locked_pages_leave_nothing_readable() {
        let mut s = store();
        let img = s.add_image(PNG).unwrap();
        let root = s.create("Hesaplar", &image_doc("cokgizli", &img), None).unwrap();
        let child = s.create_child(&root.id, &doc("altgizli")).unwrap();
        assert!(s.patch(&root.id, &Patch::Locked(true)).is_err(), "kasa olmadan kilitlenmez");
        s.create_vault("uzun parola").unwrap();
        assert!(s.patch(&root.id, &Patch::Locked(true)).unwrap().locked);
        assert!(s.summary(&child.id).unwrap().locked);

        // Açıkken okunur ve yazılır; içerik değişmediyse tarih oynamaz.
        let kept = s.save(&child.id, "", &doc("altgizli")).unwrap().updated;
        assert_eq!(s.save(&child.id, "", &doc("altgizli")).unwrap().updated, kept);
        s.save(&child.id, "", &doc("altyeni")).unwrap();
        let fresh = s.create_child(&root.id, &doc("ucuncu")).unwrap();
        assert_eq!(s.image(&img).unwrap().unwrap().1, PNG);

        for word in ["cokgizli", "altgizli", "altyeni", "ucuncu", "89504E47"] {
            assert!(!raw(&s).contains(word), "{word}");
        }
        assert!(s.search("cokgizli").unwrap().is_empty() && s.search("hesaplar").unwrap().len() == 1);
        assert!(s.list().unwrap().iter().all(|n| n.snippet.is_empty()));

        s.lock();
        assert!(s.get(&root.id).unwrap().doc.is_null() && s.image(&img).unwrap().is_none());
        assert_eq!(s.save(&root.id, "x", &doc("üzerine")).unwrap_err(), NEEDS_UNLOCK);
        assert!(s.create_child(&root.id, &doc("x")).is_err() && s.patch(&root.id, &Patch::Locked(false)).is_err());
        assert!(s.export(Some(&[root.id.clone()])).is_err());
        s.sweep_images().unwrap();
        assert!(s.unlock("yanlış parola").is_err());

        s.unlock("uzun parola").unwrap();
        assert_eq!(s.get(&fresh.id).unwrap().doc, doc("ucuncu"));
        // Ayrılan alt sayfa kilitli kalır.
        assert!(s.detach(&child.id).unwrap().locked);
        assert_eq!(s.get(&child.id).unwrap().doc, doc("altyeni"));
        assert!(!s.patch(&root.id, &Patch::Locked(false)).unwrap().locked);
        s.lock();
        assert_eq!(s.get(&root.id).unwrap().doc, image_doc("cokgizli", &img));
        assert_eq!(s.image(&img).unwrap().unwrap().1, PNG);
        assert!(s.get(&child.id).unwrap().doc.is_null());
    }

    #[test]
    fn image_also_used_in_an_open_page_stays_visible_there() {
        let mut s = store();
        s.create_vault("uzun parola").unwrap();
        let img = s.add_image(PNG).unwrap();
        s.create("açık", &image_doc("a", &img), None).unwrap();
        let n = s.create("kilitli", &image_doc("b", &img), None).unwrap();
        s.patch(&n.id, &Patch::Locked(true)).unwrap();
        s.lock();
        assert!(s.image(&img).unwrap().is_some());
    }

    #[test]
    fn forgotten_password_is_replaced_with_a_code() {
        let mut s = store();
        let codes = s.create_vault("eski parola").unwrap();
        let n = s.create("a", &doc("b"), None).unwrap();
        s.patch(&n.id, &Patch::Locked(true)).unwrap();
        assert!(s.change_password("yanlış", "yeni parola").is_err());
        s.lock();
        let state = s.unlock(&codes[0]).unwrap();
        assert!(state.unlocked && state.recovered && state.codes_left == 4);
        assert!(s.change_password("", "kısa").is_err());
        s.change_password("", "yeni parola").unwrap();
        assert!(s.change_password("", "başka parola").is_err(), "izin bir kez geçerlidir");
        let fresh = s.renew_codes("yeni parola").unwrap();
        s.lock();
        for bad in ["eski parola", &codes[0], &codes[1]] {
            assert!(s.unlock(bad).is_err());
        }
        s.unlock(&fresh[4]).unwrap();
        assert_eq!(s.get(&n.id).unwrap().doc, doc("b"));
    }

    #[test]
    fn backup_keeps_locks_and_opens_elsewhere() {
        let mut a = store();
        a.create_vault("birinci parola").unwrap();
        let img = a.add_image(PNG).unwrap();
        let root = a.create("Kilitli", &image_doc("cokgizli", &img), None).unwrap();
        a.create_child(&root.id, &doc("altgizli")).unwrap();
        a.patch(&root.id, &Patch::Locked(true)).unwrap();
        let backup = a.export(None).unwrap();
        let text = String::from_utf8_lossy(&backup);
        assert!(!text.contains("cokgizli") && !text.contains("altgizli") && !text.contains(&B64.encode(PNG)));

        // Kasası olmayan bilgisayar yedeğin kasasını, olan kendi kasasını kullanmayı sürdürür.
        for own in [false, true] {
            let mut b = store();
            if own {
                b.create_vault("ikinci parola").unwrap();
                b.lock();
            }
            b.import(&backup).unwrap();
            assert!(b.unlock("birinci parola").is_ok());
            assert_eq!(b.vault_state().unwrap().unlocked, !own);
            assert_eq!(b.get(&root.id).unwrap().doc, image_doc("cokgizli", &img));
            assert_eq!(b.image(&img).unwrap().unwrap().1, PNG);
            assert_eq!(b.list().unwrap().iter().filter(|n| n.locked).count(), 2);
        }

        // Aynı yere geri yüklemek var olanın üzerine yazmaz.
        a.import(&backup).unwrap();
        assert_eq!(a.list().unwrap().len(), 4);
        assert!(a.list().unwrap().iter().all(|n| !a.get(&n.id).unwrap().doc.is_null()));

        // Tek tek paylaşılan sayfa, açan kişinin parolası olmadan okunur.
        let mut c = store();
        let ids = c.import(&a.export(Some(&[root.id.clone()])).unwrap()).unwrap();
        assert_eq!(c.get(&ids[0]).unwrap().doc, image_doc("cokgizli", &img));
    }

    #[test]
    fn create_edit_read() {
        let s = store();
        let n = s.create("Alışveriş", &doc("süt"), None).unwrap();
        s.save(&n.id, "Alışveriş", &doc("süt, ekmek")).unwrap();
        let got = s.get(&n.id).unwrap();
        assert_eq!(got.summary.snippet, "süt, ekmek");
        assert_eq!(got.doc, doc("süt, ekmek"));
    }

    #[test]
    fn unchanged_save_keeps_date() {
        let s = store();
        let n = s.create("a", &doc("b"), None).unwrap();
        s.db.execute("UPDATE notes SET updated = 5", []).unwrap();
        assert_eq!(s.save(&n.id, "a", &doc("b")).unwrap().updated, 5);
        assert!(s.save(&n.id, "a", &doc("c")).unwrap().updated > 5);
    }

    #[test]
    fn search_handles_turkish_letters() {
        let s = store();
        s.create("IŞIK ayarları", &doc("İstanbul çekimi"), None).unwrap();
        for q in ["ışık", "isik", "istanbul", "CEKİMİ", "ayar ist"] {
            assert_eq!(s.search(q).unwrap().len(), 1, "{q}");
        }
        assert!(s.search("ankara").unwrap().is_empty());
        assert!(s.search("%").unwrap().is_empty());
    }

    #[test]
    fn hidden_and_secret_text_stay_out_of_list() {
        let s = store();
        let d = json!({"type":"doc","content":[{"type":"paragraph","content":[
            {"type":"text","text":"şifre "},
            {"type":"text","text":"hunter2","marks":[{"type":"secret"}]}]}]});
        let n = s.create("Oyun", &d, None).unwrap();
        assert_eq!(n.snippet, "şifre ••••");
        assert!(s.search("hunter2").unwrap().is_empty());
        assert_eq!(s.patch(&n.id, &Patch::Hidden(true)).unwrap().snippet, "");
        assert!(s.is_hidden(&n.id).unwrap());
    }

    #[test]
    fn purge_only_touches_trash_and_unused_images() {
        let s = store();
        let img = s.add_image(PNG).unwrap();
        let d = json!({"type":"doc","content":[{"type":"image","attrs":{"asset":img}}]});
        let n = s.create("a", &d, None).unwrap();
        s.purge(Some(&n.id)).unwrap();
        assert!(s.get(&n.id).is_ok() && s.image(&img).unwrap().is_some());
        s.patch(&n.id, &Patch::Trashed(true)).unwrap();
        s.purge_older_than(30).unwrap();
        assert!(s.get(&n.id).is_ok());
        s.purge(None).unwrap();
        assert!(s.get(&n.id).is_err() && s.image(&img).unwrap().is_none());
    }

    #[test]
    fn children_follow_their_page() {
        let s = store();
        let root = s.create("Hesaplar", &doc("ana"), None).unwrap();
        let a = s.create_child(&root.id, &doc("a")).unwrap();
        let b = s.create_child(&a.id, &doc("b")).unwrap();
        assert_eq!(b.parent.as_ref(), Some(&root.id));
        assert!(a.position < b.position);
        s.move_child(&b.id, false).unwrap();
        assert!(s.summary(&b.id).unwrap().position < s.summary(&a.id).unwrap().position);

        s.patch(&a.id, &Patch::Hidden(true)).unwrap();
        assert!(s.is_hidden(&root.id).unwrap() && s.is_hidden(&b.id).unwrap());
        assert_eq!(s.summary(&b.id).unwrap().snippet, "");
        // Ayrılan alt sayfa gizliliğini kaybetmemeli.
        let alone = s.detach(&b.id).unwrap();
        assert!(alone.hidden && alone.parent.is_none());

        s.patch(&a.id, &Patch::Trashed(true)).unwrap();
        s.patch(&root.id, &Patch::Trashed(true)).unwrap();
        assert!(s.patch(&a.id, &Patch::Trashed(false)).unwrap().parent.is_none());
        let c = s.create_child(&root.id, &doc("c")).unwrap();
        s.purge(Some(&root.id)).unwrap();
        assert!(s.get(&c.id).is_err() && s.get(&a.id).is_ok());
    }

    #[test]
    fn quiet_pages_have_no_snippet() {
        let s = store();
        let n = s.create("Valorant", &doc("kullanıcı şifre"), None).unwrap();
        let q = s.patch(&n.id, &Patch::Quiet(true)).unwrap();
        assert!(q.snippet.is_empty() && q.quiet && !q.hidden);
        assert_eq!(s.search("şifre").unwrap().len(), 1);
    }

    #[test]
    fn colors_are_names_or_hex() {
        let s = store();
        for ok in ["teal", "#12abEF"] {
            assert!(s.save_category(None, "x", Some(ok.into())).is_ok(), "{ok}");
        }
        for bad in ["#12abe", "url(x)", "#12abeg", "#ışşa"] {
            assert!(s.save_category(None, "x", Some(bad.into())).is_err(), "{bad}");
        }
    }

    #[test]
    fn opens_first_release_database() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL,
               body TEXT NOT NULL DEFAULT '', search TEXT NOT NULL DEFAULT '', category TEXT, color TEXT,
               starred INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
               created INTEGER NOT NULL, updated INTEGER NOT NULL, trashed INTEGER);
             INSERT INTO notes (id, title, doc, created, updated) VALUES ('a', 'Eski', '{}', 1, 1);",
        )
        .unwrap();
        let s = Store::open(db).unwrap();
        assert_eq!(s.list().unwrap()[0].title, "Eski");
        assert!(s.create_child("a", &doc("x")).is_ok());
    }

    #[test]
    fn sharing_a_page_brings_its_children() {
        let a = store();
        let root = a.create("Üst", &doc("x"), None).unwrap();
        a.create_child(&root.id, &doc("bir")).unwrap();
        a.create_child(&root.id, &doc("iki")).unwrap();
        a.create("Başka", &doc("y"), None).unwrap();
        let file = a.export(Some(&[root.id])).unwrap();
        let mut b = store();
        assert_eq!(b.import(&file).unwrap().len(), 3);
        let list = b.list().unwrap();
        let top = list.iter().find(|n| n.title == "Üst").unwrap();
        assert_eq!(list.iter().filter(|n| n.parent.as_ref() == Some(&top.id)).count(), 2);
    }

    #[test]
    fn rejects_non_images() {
        assert!(store().add_image(b"<svg onload=alert(1)>").is_err());
    }

    #[test]
    fn deleting_category_keeps_notes() {
        let s = store();
        let c = s.save_category(None, " İş ", Some("red".into())).unwrap();
        assert_eq!(c.name, "İş");
        let n = s.create("a", &doc("b"), Some(c.id.clone())).unwrap();
        s.delete_category(&c.id).unwrap();
        assert_eq!(s.summary(&n.id).unwrap().category, None);
    }

    #[test]
    fn share_round_trip() {
        let a = store();
        let c = a.save_category(None, "Oyun", Some("blue".into())).unwrap();
        let img = a.add_image(PNG).unwrap();
        let first = a.create("Bir", &doc("x"), Some(c.id)).unwrap();
        let d = json!({"type":"doc","content":[
            {"type":"image","attrs":{"asset":img}},
            {"type":"paragraph","content":[{"type":"text","text":"git","marks":[
                {"type":"link","attrs":{"href":format!("{NOTE_LINK}{}", first.id)}}]}]}]});
        a.create("İki", &d, None).unwrap();
        let file = a.export(None).unwrap();

        let mut b = store();
        b.save_category(None, "oyun", None).unwrap();
        assert_eq!(b.import(&file).unwrap().len(), 2);
        assert_eq!(b.import(&file).unwrap().len(), 2);
        assert_eq!(b.categories().unwrap().len(), 1);
        let list = b.list().unwrap();
        assert_eq!(list.len(), 4);
        for two in list.iter().filter(|n| n.title == "İki") {
            let doc = b.get(&two.id).unwrap().doc;
            let asset = doc["content"][0]["attrs"]["asset"].as_str().unwrap();
            assert!(b.image(asset).unwrap().is_some());
            let href = doc["content"][1]["content"][0]["marks"][0]["attrs"]["href"].as_str().unwrap();
            assert_eq!(b.summary(href.strip_prefix(NOTE_LINK).unwrap()).unwrap().title, "Bir");
        }
    }

    #[test]
    fn bad_import_changes_nothing() {
        let mut s = store();
        assert!(s.import(b"merhaba").is_err());
        let bad = json!({"format":"robznote","version":1,
            "notes":[{"id":"x","title":"t","doc":doc("a"),"created":1,"updated":1}],
            "categories":[{"id":"c","name":"K","color":null}],
            "images":[{"id":"i","data":"bozuk!"}]});
        assert!(s.import(bad.to_string().as_bytes()).is_err());
        assert!(s.list().unwrap().is_empty() && s.categories().unwrap().is_empty());
    }

    /// `cargo test --release -- --ignored --nocapture speed`
    #[test]
    #[ignore]
    fn speed() {
        // Gerçek açılış ve arama süresi için bellekte değil, şifreli dosyada ölçülür.
        let dir = std::env::temp_dir().join(format!("robz-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = Store::open(crate::disk::open(&dir).unwrap()).unwrap();
        let text = "Lorem ipsum yayında gizli sayfa ışık ".repeat(50);
        for i in 0..10_000 {
            s.create(&format!("Sayfa {i}"), &doc(&text), None).unwrap();
        }
        drop(s);
        let t = std::time::Instant::now();
        let s = Store::open(crate::disk::open(&dir).unwrap()).unwrap();
        println!("Açılış: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        s.list().unwrap();
        println!("10.000 sayfa listeleme: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        s.search("sayfa 9999").unwrap();
        println!("10.000 sayfada arama: {:?}", t.elapsed());
        drop(s);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
