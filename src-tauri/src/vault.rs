//! Kilitli sayfaların anahtarı. Rastgele bir kasa anahtarı içeriği şifreler; bu anahtar da kullanıcının
//! parolasıyla ve kurtarma kodlarıyla ayrı ayrı mühürlenir. Parola ve kodlar hiçbir yere yazılmaz.

use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{rand_core::RngCore, Aead, OsRng},
    AeadCore, KeyInit, XChaCha20Poly1305,
};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

const CODES: usize = 5;
const CODE_CHARS: usize = 20;
/// Birbirine karışan harfler (I, L, O, U) yoktur. 20 karakter 100 bittir, denenerek bulunamaz.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const NONCE: usize = 24;

#[derive(Clone)]
pub struct Key(Zeroizing<[u8; 32]>);

impl Key {
    fn random() -> Self {
        let mut k = Zeroizing::new([0u8; 32]);
        OsRng.fill_bytes(&mut *k);
        Self(k)
    }

    fn derive(secret: &str, salt: &[u8]) -> Option<Self> {
        // 64 MiB ve 3 tur: normal bir bilgisayarda saniyenin altında, toplu denemede pahalı.
        let params = Params::new(64 * 1024, 3, 1, Some(32)).ok()?;
        let mut out = Zeroizing::new([0u8; 32]);
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(secret.as_bytes(), salt, &mut *out)
            .ok()?;
        Some(Self(out))
    }

    pub fn seal(&self, data: &[u8]) -> Option<Vec<u8>> {
        let nonce = XChaCha20Poly1305::generate_nonce(&mut OsRng);
        let sealed = XChaCha20Poly1305::new((&*self.0).into()).encrypt(&nonce, data).ok()?;
        Some([nonce.as_slice(), &sealed].concat())
    }

    /// Anahtar yanlışsa ya da veri değiştirilmişse `None` döner.
    pub fn open(&self, data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
        let (nonce, sealed) = data.split_at_checked(NONCE)?;
        XChaCha20Poly1305::new((&*self.0).into()).decrypt(nonce.into(), sealed).ok().map(Zeroizing::new)
    }
}

/// Diskte duran kısım. İçinden parola, kod ya da kasa anahtarı çıkarılamaz.
#[derive(Serialize, Deserialize, Clone)]
pub struct Vault {
    pub id: String,
    version: u32,
    password_salt: String,
    password: String,
    code_salt: String,
    codes: Vec<String>,
}

#[derive(PartialEq, Debug, Clone, Copy)]
pub enum Opened {
    ByPassword,
    ByCode,
}

fn salt() -> [u8; 16] {
    let mut s = [0u8; 16];
    OsRng.fill_bytes(&mut s);
    s
}

fn new_code() -> String {
    let mut raw = [0u8; CODE_CHARS];
    OsRng.fill_bytes(&mut raw);
    let chars: Vec<u8> = raw.iter().map(|b| ALPHABET[usize::from(b % 32)]).collect();
    chars.chunks(5).map(|c| String::from_utf8_lossy(c).into_owned()).collect::<Vec<_>>().join("-")
}

/// Küçük harf, boşluk ve tire farkını yok sayar; benzer harfleri düzeltir.
fn clean_code(text: &str) -> Option<String> {
    let code: String = text
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            c => c,
        })
        .collect();
    (code.len() == CODE_CHARS && code.bytes().all(|b| ALPHABET.contains(&b))).then_some(code)
}

impl Vault {
    pub fn create(password: &str) -> Option<(Self, Key, Vec<String>)> {
        let key = Key::random();
        let mut vault = Self {
            id: uuid::Uuid::new_v4().to_string(),
            version: 1,
            password_salt: String::new(),
            password: String::new(),
            code_salt: String::new(),
            codes: vec![],
        };
        vault.set_password(&key, password)?;
        let codes = vault.renew_codes(&key)?;
        Some((vault, key, codes))
    }

    pub fn set_password(&mut self, key: &Key, password: &str) -> Option<()> {
        let salt = salt();
        self.password = B64.encode(Key::derive(password, &salt)?.seal(&*key.0)?);
        self.password_salt = B64.encode(salt);
        Some(())
    }

    /// Yeni kodlar üretir; eskileri artık hiçbir şeyi açmaz.
    pub fn renew_codes(&mut self, key: &Key) -> Option<Vec<String>> {
        let salt = salt();
        let codes: Vec<String> = (0..CODES).map(|_| new_code()).collect();
        let boxes = codes
            .iter()
            .map(|c| Some(B64.encode(Key::derive(&clean_code(c)?, &salt)?.seal(&*key.0)?)))
            .collect::<Option<Vec<_>>>()?;
        self.codes = boxes;
        self.code_salt = B64.encode(salt);
        Some(codes)
    }

    pub fn codes_left(&self) -> usize {
        self.codes.len()
    }

    /// Kullanılan kurtarma kodu listeden düşer; çağıran kasayı yeniden kaydetmelidir.
    pub fn open(&mut self, secret: &str) -> Option<(Key, Opened)> {
        if self.version != 1 {
            return None;
        }
        let unwrap = |by: &Key, sealed: &str| {
            let raw = by.open(&B64.decode(sealed).ok()?)?;
            Some(Key(Zeroizing::new(raw.as_slice().try_into().ok()?)))
        };
        let by = Key::derive(secret, &B64.decode(&self.password_salt).ok()?)?;
        if let Some(key) = unwrap(&by, &self.password) {
            return Some((key, Opened::ByPassword));
        }
        let by = Key::derive(&clean_code(secret)?, &B64.decode(&self.code_salt).ok()?)?;
        let at = self.codes.iter().position(|c| unwrap(&by, c).is_some())?;
        let key = unwrap(&by, &self.codes[at])?;
        self.codes.remove(at);
        Some((key, Opened::ByCode))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn password_and_codes_open_the_same_key() {
        let (mut v, key, codes) = Vault::create("doğru parola").unwrap();
        let sealed = key.seal(b"gizli").unwrap();
        assert!(v.open("yanlış parola").is_none());
        assert!(v.open(&new_code()).is_none());
        let (k, how) = v.open("doğru parola").unwrap();
        assert!(how == Opened::ByPassword && k.open(&sealed).unwrap().as_slice() == b"gizli");

        // Kod küçük harfle ve tiresiz de yazılabilir, ama bir kez kullanılır.
        let typed = codes[2].to_lowercase().replace('-', " ");
        let (k, how) = v.open(&typed).unwrap();
        assert!(how == Opened::ByCode && k.open(&sealed).is_some());
        assert_eq!(v.codes_left(), CODES - 1);
        assert!(v.open(&typed).is_none());

        // Yenilenince eski kodlar ve eski parola geçersizdir.
        let fresh = v.renew_codes(&k).unwrap();
        v.set_password(&k, "yeni parola").unwrap();
        assert!(v.open(&codes[0]).is_none() && v.open("doğru parola").is_none());
        assert!(v.open(&fresh[0]).is_some() && v.open("yeni parola").is_some());

        let stored = serde_json::to_string(&v).unwrap();
        assert!(!stored.contains("parola") && fresh.iter().all(|c| !stored.contains(c.as_str())));
    }

    #[test]
    fn changed_data_does_not_open() {
        let key = Key::random();
        let mut sealed = key.seal(b"gizli").unwrap();
        *sealed.last_mut().unwrap() ^= 1;
        assert!(key.open(&sealed).is_none() && key.open(b"kisa").is_none());
        assert_ne!(key.seal(b"a"), key.seal(b"a"));
    }
}
