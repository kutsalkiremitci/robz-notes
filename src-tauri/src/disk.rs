//! Not dosyasının diskteki şifrelemesi (SQLCipher) ve anahtarının saklanması.
//!
//! Anahtar Windows'ta DPAPI ile kullanıcı hesabına bağlanır: dosyalar başka bir bilgisayara ya da hesaba
//! kopyalanınca açılmaz. Diğer sistemlerde yalnızca bu kullanıcının okuyabildiği bir dosyada durur.

use crate::{lang::t, store::Res};
use rusqlite::Connection;
use std::{fs, io::Read, path::Path};
use zeroize::Zeroizing;

const PLAIN_HEADER: &[u8; 16] = b"SQLite format 3\0";

type DbKey = Zeroizing<[u8; 32]>;

fn broken(e: impl std::fmt::Display) -> String {
    format!(
        "{}\n\n{e}",
        t(
            "Notların açılamadı. Dosyalara dokunulmadı. Notlar yalnızca oluşturuldukları bilgisayar hesabında açılır; hesap ya da bilgisayar değiştiyse yedeğini içe aktar.",
            "Your notes couldn't be opened. No file was changed. Notes only open in the computer account they were created in; if the account or computer changed, import your backup.",
        )
    )
}

/// Dosyayı önce yanına yazar, sonra yerine koyar; yarım kalmış bir anahtar dosyası oluşmaz.
fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let temp = path.with_extension("tmp");
    let _ = fs::remove_file(&temp);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&temp)?;
    file.write_all(data)?;
    file.sync_all()?;
    drop(file);
    fs::rename(temp, path)
}

fn load_key(path: &Path) -> Res<Option<DbKey>> {
    let data = match fs::read(path) {
        Ok(d) => Zeroizing::new(d),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(broken(e)),
    };
    let raw = os::unprotect(&data).ok_or_else(|| broken("notes.key"))?;
    let key: [u8; 32] = raw.as_slice().try_into().map_err(|_| broken("notes.key"))?;
    Ok(Some(Zeroizing::new(key)))
}

fn new_key(path: &Path) -> Res<DbKey> {
    use chacha20poly1305::aead::{rand_core::RngCore, OsRng};
    let mut key: DbKey = Zeroizing::new([0u8; 32]);
    OsRng.fill_bytes(&mut *key);
    let sealed = os::protect(&*key).ok_or_else(|| broken("notes.key"))?;
    write_private(path, &sealed).map_err(broken)?;
    // Geri okunamayan bir anahtarla hiçbir şey şifrelenmez.
    match load_key(path)? {
        Some(k) if k == key => Ok(key),
        _ => Err(broken("notes.key")),
    }
}

fn pragma_key(key: &DbKey) -> Zeroizing<String> {
    let mut hex = Zeroizing::new(String::with_capacity(64));
    for b in key.iter() {
        hex.push_str(&format!("{b:02x}"));
    }
    Zeroizing::new(format!("x'{}'", *hex))
}

fn open_with(path: &Path, key: &DbKey) -> Res<Connection> {
    let db = Connection::open(path).map_err(broken)?;
    db.pragma_update(None, "key", pragma_key(key).as_str()).map_err(broken)?;
    db.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).map_err(broken)?;
    Ok(db)
}

fn is_plain(path: &Path) -> bool {
    let mut head = [0u8; 16];
    fs::File::open(path).and_then(|mut f| f.read_exact(&mut head)).is_ok() && &head == PLAIN_HEADER
}

/// Klasördeki not dosyasını açar; yoksa oluşturur, şifresizse önce şifreli hâline taşır.
pub fn open(dir: &Path) -> Res<Connection> {
    let (file, key_file) = (dir.join("notes.db"), dir.join("notes.key"));
    let key = match load_key(&key_file)? {
        Some(k) => k,
        // Şifreli dosya var ama anahtarı yok: yeni anahtar üretmek hiçbir şeyi açmaz.
        None if file.exists() && !is_plain(&file) && fs::metadata(&file).is_ok_and(|m| m.len() > 0) => {
            return Err(broken("notes.key"));
        }
        None => new_key(&key_file)?,
    };
    if is_plain(&file) {
        encrypt(&file, &key)?;
    }
    open_with(&file, &key)
}

const TABLES: [&str; 4] = ["notes", "categories", "images", "kv"];

fn counts(db: &Connection) -> rusqlite::Result<Vec<i64>> {
    TABLES
        .iter()
        .map(|t| {
            let exists: bool =
                db.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?1", [t], |r| r.get(0))?;
            if exists { db.query_row(&format!("SELECT count(*) FROM {t}"), [], |r| r.get(0)) } else { Ok(-1) }
        })
        .collect()
}

/// Şifresiz dosyanın şifreli kopyasını çıkarır, doğrular ve ancak ondan sonra eskisinin yerine koyar.
fn encrypt(file: &Path, key: &DbKey) -> Res<()> {
    let next = file.with_extension("db-new");
    let _ = fs::remove_file(&next);
    let before = {
        let db = Connection::open(file).map_err(broken)?;
        // Yazılmamış son değişiklikler ana dosyaya geçsin.
        db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(())).map_err(broken)?;
        db.query_row("PRAGMA journal_mode = DELETE", [], |_| Ok(())).map_err(broken)?;
        let path = next.to_str().ok_or_else(|| broken("notes.db"))?;
        db.execute("ATTACH DATABASE ?1 AS next KEY ?2", [path, pragma_key(key).as_str()]).map_err(broken)?;
        db.query_row("SELECT sqlcipher_export('next')", [], |_| Ok(())).map_err(broken)?;
        let n = counts(&db).map_err(broken)?;
        db.execute_batch("DETACH DATABASE next").map_err(broken)?;
        n
    };
    {
        let db = open_with(&next, key)?;
        let ok: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(broken)?;
        if ok != "ok" || counts(&db).map_err(broken)? != before {
            return Err(broken("notes.db-new"));
        }
    }
    fs::rename(&next, file).map_err(broken)
}

#[cfg(windows)]
mod os {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB},
    };
    use zeroize::{Zeroize, Zeroizing};

    fn run(data: &[u8], protect: bool) -> Option<Zeroizing<Vec<u8>>> {
        let input = CRYPT_INTEGER_BLOB { cbData: data.len().try_into().ok()?, pbData: data.as_ptr().cast_mut() };
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        let none = std::ptr::null_mut();
        // SAFETY: girdi çağrı boyunca yaşar; çıktı Windows tarafından ayrılır, kopyalanır, silinir ve bırakılır.
        unsafe {
            let ok = if protect {
                CryptProtectData(&input, std::ptr::null(), std::ptr::null(), none, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            } else {
                CryptUnprotectData(&input, std::ptr::null_mut(), std::ptr::null(), none, std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            };
            if ok == 0 || out.pbData.is_null() {
                return None;
            }
            let slice = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
            let copy = Zeroizing::new(slice.to_vec());
            slice.zeroize();
            LocalFree(out.pbData.cast());
            Some(copy)
        }
    }

    pub fn protect(data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        run(data, true)
    }

    pub fn unprotect(data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        run(data, false)
    }
}

#[cfg(not(windows))]
mod os {
    use zeroize::Zeroizing;

    pub fn protect(data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        Some(Zeroizing::new(data.to_vec()))
    }

    pub fn unprotect(data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        protect(data)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;
    use serde_json::json;

    fn temp() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("robz-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn leaks(dir: &Path, word: &str) -> bool {
        fs::read_dir(dir).unwrap().any(|f| {
            fs::read(f.unwrap().path()).unwrap().windows(word.len()).any(|w| w == word.as_bytes())
        })
    }

    #[test]
    fn plain_notes_move_to_an_encrypted_file() {
        let dir = temp();
        let doc = json!({"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"benzersizmetin"}]}]});
        let id = {
            let s = Store::open(Connection::open(dir.join("notes.db")).unwrap()).unwrap();
            s.create("benzersizbaslik", &doc, None).unwrap().id
        };
        assert!(leaks(&dir, "benzersizmetin"));
        for _ in 0..2 {
            let s = Store::open(open(&dir).unwrap()).unwrap();
            let n = s.get(&id).unwrap();
            assert!(n.doc == doc && n.summary.title == "benzersizbaslik");
            assert!(!leaks(&dir, "benzersizmetin") && !leaks(&dir, "benzersizbaslik"));
        }
        assert!(!dir.join("notes.db-new").exists());

        // Anahtar kaybolursa dosya açılmaz ve üzerine yazılmaz.
        let before = fs::read(dir.join("notes.db")).unwrap();
        fs::remove_file(dir.join("notes.key")).unwrap();
        assert!(open(&dir).is_err());
        assert!(fs::read(dir.join("notes.db")).unwrap() == before && !dir.join("notes.key").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    /// Uygulama düzgün kapanmadıysa notların çoğu ana dosyada değil, yanındaki WAL dosyasındadır.
    #[test]
    fn notes_left_in_the_wal_are_not_lost() {
        let (live, dir) = (temp(), temp());
        let db = Connection::open(live.join("notes.db")).unwrap();
        let s = Store::open(db).unwrap();
        let id = s.create("sondakika", &json!({"type":"doc","content":[]}), None).unwrap().id;
        for f in ["notes.db", "notes.db-wal"] {
            fs::copy(live.join(f), dir.join(f)).unwrap();
        }
        assert!(fs::metadata(dir.join("notes.db-wal")).unwrap().len() > 0);
        let moved = Store::open(open(&dir).unwrap()).unwrap();
        assert_eq!(moved.get(&id).unwrap().summary.title, "sondakika");
        assert!(!leaks(&dir, "sondakika"));
        drop((s, moved));
        fs::remove_dir_all(live).unwrap();
        fs::remove_dir_all(dir).unwrap();
    }
}
