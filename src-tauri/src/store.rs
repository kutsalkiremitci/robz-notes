//! Notların yerel SQLite deposu. Arayüzden ve işletim sisteminden bağımsızdır.

use crate::lang::t;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::path::Path;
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
    max(n.quiet, coalesce(p.quiet, 0)), n.parent, n.position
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
        parent: r.get(12)?,
        position: r.get(13)?,
        created: r.get(8)?,
        updated: r.get(9)?,
        trashed: r.get(10)?,
    })
}

pub struct Store {
    db: Connection,
}

impl Store {
    pub fn open(path: &Path) -> Res<Self> {
        Self::init(Connection::open(path).map_err(err)?)
    }

    fn init(db: Connection) -> Res<Self> {
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA secure_delete = ON;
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
             CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )
        .map_err(err)?;
        let store = Self { db };
        store.add_column("parent", "TEXT REFERENCES notes(id) ON DELETE CASCADE")?;
        store.add_column("position", "INTEGER NOT NULL DEFAULT 0")?;
        store.add_column("quiet", "INTEGER NOT NULL DEFAULT 0")?;
        store
            .db
            .execute_batch("CREATE INDEX IF NOT EXISTS notes_parent ON notes(parent)")
            .map_err(err)?;
        Ok(store)
    }

    /// 0.1.0 öncesi veritabanlarını yeni sütunlarla tamamlar.
    fn add_column(&self, name: &str, kind: &str) -> Res<()> {
        let exists: bool = self
            .db
            .query_row("SELECT count(*) FROM pragma_table_info('notes') WHERE name = ?1", [name], |r| r.get(0))
            .map_err(err)?;
        if !exists {
            self.db
                .execute_batch(&format!("ALTER TABLE notes ADD COLUMN {name} {kind}"))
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
        Ok(Note { summary, doc: serde_json::from_str(&doc).map_err(err)? })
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
        let child = self.create("", doc, None)?;
        self.db
            .execute(
                "UPDATE notes SET parent = ?2,
                 position = (SELECT coalesce(max(position), 0) + 1 FROM notes WHERE parent = ?2) WHERE id = ?1",
                [&child.id, &root],
            )
            .map_err(err)?;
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
                "UPDATE notes SET (hidden, quiet, category) =
                   (SELECT max(p.hidden, notes.hidden), max(p.quiet, notes.quiet), p.category FROM notes p WHERE p.id = notes.parent),
                   parent = NULL, position = 0
                 WHERE id = ?1 AND parent IS NOT NULL",
                [id],
            )
            .map_err(err)?;
        self.summary(id)
    }

    /// İçerik değişmediyse düzenlenme tarihine dokunmaz.
    pub fn save(&self, id: &str, title: &str, doc: &Value) -> Res<Summary> {
        let body = doc_text(doc);
        let search = fold(&format!("{title}\n{body}"));
        self.db
            .prepare_cached(
                "UPDATE notes SET title = ?2, doc = ?3, body = ?4, search = ?5, updated = ?6
                 WHERE id = ?1 AND (title <> ?2 OR doc <> ?3)",
            )
            .and_then(|mut q| q.execute(params![id, title, doc.to_string(), body, search, now()]))
            .map_err(err)?;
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
        if data.len() > MAX_IMAGE {
            return Err(t("Resim 25 MB'tan büyük. Daha küçük bir resim seç.", "The image is larger than 25 MB. Choose a smaller one.").into());
        }
        let mime = image_mime(data).ok_or(t("Bu dosya eklenemiyor. PNG, JPEG, GIF veya WebP seç.", "This file can't be added. Choose a PNG, JPEG, GIF or WebP."))?;
        let id = new_id();
        self.db
            .execute("INSERT INTO images VALUES (?1, ?2, ?3)", params![id, mime, data])
            .map_err(err)?;
        Ok(id)
    }

    pub fn image(&self, id: &str) -> Res<Option<(String, Vec<u8>)>> {
        self.db
            .query_row("SELECT mime, data FROM images WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .map_err(err)
    }

    /// Verilen sayfaları alt sayfalarıyla paketler. `ids` boşsa çöp dışındaki her şeyi alır.
    pub fn export(&self, ids: Option<&[String]>) -> Res<Vec<u8>> {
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
            let Note { summary: s, doc } = self.get(id)?;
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
                parent: s.parent.filter(|p| ids.contains(p)),
                position: s.position,
                created: s.created,
                updated: s.updated,
            });
        }
        let mut images = vec![];
        for id in used_images {
            if let Some((_, data)) = self.image(&id)? {
                images.push(BundleImage { id, data: B64.encode(data) });
            }
        }
        let mut categories = self.categories()?;
        categories.retain(|c| used_cats.contains(&c.id));
        serde_json::to_vec(&Bundle { format: FORMAT.into(), version: 1, notes, categories, images }).map_err(err)
    }

    /// Paketi yeni kimliklerle ekler; mevcut sayfaların üzerine asla yazmaz.
    pub fn import(&mut self, data: &[u8]) -> Res<Vec<String>> {
        let bundle: Bundle =
            serde_json::from_slice(data).map_err(|_| t("Bu dosya bir Robz Notes sayfası değil.", "This file isn't a Robz Notes page."))?;
        if bundle.format != FORMAT {
            return Err(t("Bu dosya bir Robz Notes sayfası değil.", "This file isn't a Robz Notes page.").into());
        }
        if bundle.version != 1 {
            return Err(t("Bu dosya daha yeni bir Robz Notes sürümüyle kaydedilmiş. Uygulamayı güncelle.", "This file was saved with a newer version of Robz Notes. Update the app.").into());
        }
        if bundle.notes.iter().any(|n| n.doc["type"] != "doc") {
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
        let mut image_map = HashMap::new();
        for img in bundle.images {
            let data = B64.decode(&img.data).map_err(|_| t("Dosyadaki bir resim bozuk. Hiçbir şey eklenmedi.", "An image in the file is damaged. Nothing was added."))?;
            image_map.insert(img.id, self.add_image(&data)?);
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
        let note_map: HashMap<String, String> =
            bundle.notes.iter().map(|n| (n.id.clone(), new_id())).collect();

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
            let body = doc_text(&n.doc);
            self.db
                .execute(
                    "INSERT INTO notes (id, title, doc, body, search, category, color, starred, pinned, hidden, created, updated, quiet, position)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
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
                        n.position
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
        Store::init(Connection::open_in_memory().unwrap()).unwrap()
    }

    fn doc(text: &str) -> Value {
        json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":text}]}]})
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
        let s = Store::init(db).unwrap();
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
        let s = store();
        s.db.execute_batch("BEGIN").unwrap();
        let text = "Lorem ipsum yayında gizli sayfa ışık ".repeat(50);
        for i in 0..10_000 {
            s.create(&format!("Sayfa {i}"), &doc(&text), None).unwrap();
        }
        s.db.execute_batch("COMMIT").unwrap();
        let t = std::time::Instant::now();
        s.list().unwrap();
        println!("10.000 sayfa listeleme: {:?}", t.elapsed());
        let t = std::time::Instant::now();
        s.search("sayfa 9999").unwrap();
        println!("10.000 sayfada arama: {:?}", t.elapsed());
    }
}
