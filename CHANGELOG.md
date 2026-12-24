# Değişiklikler

Her sürümün notları `## X.Y.Z` başlığı altında, önce Türkçe sonra İngilizce durur. Uygulamadaki yenilikler penceresi ve
sürüm iş akışı (.github/workflows/release.yml) bu dosyayı okur; başlıkların ve `<!-- -->` satırlarının biçimini bozma.

## 1.0.2

<!-- date 2026-12-24 -->
<!-- tr -->
- **Sürükleyip bırakma.** Bir sayfayı listeden tutup kategoriye, Yıldızlılar'a, Gizli sayfalar'a veya Çöp'e bırakabilirsin. Vazgeçersen Esc'e bas.

<!-- en -->
<details><summary>English</summary>

- **Drag and drop.** Drag a page from the list onto a category, Starred, Hidden pages or Trash. Press Esc to cancel.

</details>
<!-- end -->

## 1.0.1

<!-- date 2026-12-24 -->
<!-- tr -->
- **Gizlenen sayfa düzeltmesi.** 1.0.0'da pencere gizlemesi kapalıyken “Yayında gizle” dediğin sayfanın içeriği yayında görünüyordu. Gizlediğin sayfa artık her durumda gizli kalır.
- **Sadeleşen ayar.** Kapak yalnızca bütün pencereyi gizler. “Ne gizlensin?” seçeneği kalktı.
- **Kilit hemen devreye girer.** “Parolayla kilitle” dediğin sayfa artık hemen kapanır ve parola sorar.

<!-- en -->
<details><summary>English</summary>

- **Hidden page fix.** In 1.0.0, a page you chose to hide still showed on stream while window hiding was off. A hidden page now stays hidden in every case.
- **Simpler setting.** The shutter only hides the whole window. The “What to hide” option is gone.
- **Locks take effect at once.** A page you lock with a password now closes right away and asks for it.

</details>
<!-- end -->

## 1.0.0

<!-- date 2026-12-24 -->
<!-- tr -->
- **Yayında gizleme.** Uygulamanın tamamı ya da yalnızca seçtiğin sayfaların içeriği Discord ve OBS yayınında görünmez. Sol üstteki kapak gerçek durumu gösterir.
- **Örtülü metin.** Şifreler ekranda okunmaz, tıklayınca kopyalanır.
- **Kilitli sayfalar.** Seçtiğin sayfalar parolayla açılır ve içerikleri ayrıca şifrelenir. Parolanı unutursan kurtarma kodlarından biriyle geri alırsın.
- **Şifreli kayıt.** Bütün notların diskte şifreli durur; dosyayı kopyalayan biri okuyamaz.
- **Alt sayfalar.** Bir sayfanın içine sekmeler hâlinde başka sayfalar ekle.
- **Zengin düzenleyici.** Tablo, açılır bölüm, yapılacaklar listesi, resim, bağlantı, vurgulama, yazı boyutu ve Markdown. Eklemek için `/` yaz.
- **Düzen.** Kategori, 12 renk ve özel renk, yıldız, sabitleme, çöp, arama ve hızlı geçiş. Kısa açıklaması görünmesin istediğin sayfada onu gizle.
- **Paylaşma ve yedek.** Sayfalar `.robznote` dosyasıyla gönderilir ve yedeklenir.
- **Türkçe ve İngilizce.** Dil sistemine göre seçilir, istediğin zaman değişir.
- **Uygulama içinden güncelleme.** Ayarlardan kapatılabilir.

<!-- en -->
<details><summary>English</summary>

- **Hiding on stream.** The whole app, or only the content of pages you choose, stays out of Discord and OBS streams. The shutter at the top left shows the real state.
- **Covered text.** Passwords are unreadable on screen and copied with a click.
- **Locked pages.** Pages you choose open with a password, and their content is encrypted separately. If you forget it, a recovery code gets them back.
- **Encrypted storage.** All your notes are encrypted on disk, so someone who copies the file can't read it.
- **Subpages.** Add more pages inside a page, shown as tabs.
- **Rich editor.** Tables, collapsible sections, to-do lists, images, links, highlights, text sizes and Markdown. Type `/` to insert.
- **Organizing.** Categories, 12 colors plus your own, stars, pins, trash, search and a quick switcher. Hide the preview of any page you like.
- **Sharing and backup.** Pages are sent and backed up as `.robznote` files.
- **English and Turkish.** Follows your system language, and you can change it any time.
- **In-app updates.** You can turn them off in Settings.

</details>
<!-- end -->
