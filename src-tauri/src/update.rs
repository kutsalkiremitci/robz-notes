//! Yeni sürümü GitHub'dan denetler ve kurar. İmza ve sürüm eşleşmesi eklenti tarafından doğrulanır.
//! Denetim yalnızca sürüm dosyasını indirir; notlar ya da kullanıcıya ait bir bilgi gönderilmez.

use crate::{lang::t, lock, App, Res};
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    version: String,
    notes: String,
    /// Değilse kullanıcı indirme sayfasına yönlendirilir (Linux'ta paket yöneticisiyle kurulanlar).
    can_install: bool,
}

fn can_install() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

#[tauri::command]
pub async fn check_update(handle: AppHandle, app: State<'_, App>) -> Res<Option<Info>> {
    let offline = |_| t("Güncelleme denetlenemedi. İnternet bağlantını kontrol et.", "Couldn't check for updates. Check your internet connection.").to_string();
    let builder = handle.updater_builder().timeout(Duration::from_secs(20));
    // Testler kendi sunucusunu gösterebilsin; yayınlanan sürümde bu yol yoktur.
    #[cfg(debug_assertions)]
    let builder = match std::env::var("ROBZ_NOTES_UPDATE_URL").ok().and_then(|u| u.parse().ok()) {
        Some(url) => builder.endpoints(vec![url]).map_err(offline)?,
        None => builder,
    };
    let found = builder.build().map_err(offline)?.check().await.map_err(offline)?;
    let info = found.as_ref().map(|u| Info {
        version: u.version.clone(),
        notes: u.body.clone().unwrap_or_default(),
        can_install: can_install(),
    });
    *lock(&app.update) = found;
    Ok(info)
}

/// Windows'ta kurulum başlayınca uygulama kendiliğinden kapanır; bu yüzden arayüz önce her şeyi kaydeder.
#[tauri::command]
pub async fn install_update(handle: AppHandle, app: State<'_, App>) -> Res<()> {
    let update: Option<Update> = lock(&app.update).clone();
    let Some(mut update) = update else {
        return Err(t("Önce güncellemeleri denetle.", "Check for updates first.").into());
    };
    // Denetimdeki kısa süre sınırı indirmeye uygulanmasın.
    update.timeout = Some(Duration::from_secs(15 * 60));
    let (mut done, mut told) = (0u64, Instant::now());
    let progress = |chunk: usize, total: Option<u64>| {
        done += chunk as u64;
        if told.elapsed() > Duration::from_millis(100) {
            told = Instant::now();
            let _ = handle.emit("update-progress", total.map(|t| (done * 100 / t.max(1)).min(100)));
        }
    };
    update.download_and_install(progress, || {}).await.map_err(|e| {
        eprintln!("güncelleme: {e}");
        t("Güncelleme kurulamadı. Notların yerinde duruyor, biraz sonra yeniden dene.", "The update couldn't be installed. Your notes are safe; try again in a while.").to_string()
    })?;
    handle.restart()
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_tampered_manifest_cannot_downgrade() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = &conf["plugins"]["updater"];
        assert_eq!(updater["requireSignedVersion"], true);
        assert!(updater.get("allowDowngrades").is_none() && updater.get("dangerousInsecureTransportProtocol").is_none());
        assert!(updater["endpoints"].as_array().unwrap().iter().all(|u| u.as_str().unwrap().starts_with("https://github.com/kutsalkiremitci/robz-notes/")));
    }
}
