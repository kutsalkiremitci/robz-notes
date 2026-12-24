; Kurulum sihirbazının metinleri. Görseller tauri.conf.json'da tanımlıdır.
BrandingText "Robz Notes ${VERSION}"

!define MUI_WELCOMEPAGE_TITLE "Robz Notes'a hoş geldin"
!define MUI_WELCOMEPAGE_TEXT "Yayında görünmeyen, hızlı ve yerel not defteri.$\r$\n$\r$\nDiscord'da ekran paylaşırken ya da OBS ile yayındayken notlarını sen görürsün, izleyenler görmez.$\r$\n$\r$\nKurulum yönetici izni istemez ve birkaç saniye sürer. Notların yalnızca bu bilgisayarda durur.$\r$\n$\r$\nDevam etmek için İleri'ye bas."

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_TITLE "Robz Notes hazır"
  !define MUI_FINISHPAGE_TEXT "Gizlemeyi denemek için uygulama açıkken Win+Shift+S ile ekran alıntısı al. Pencere alıntıda yoksa yayında da görünmez.$\r$\n$\r$\nCtrl+Shift+Boşluk notlarını her yerden çağırır."
  !define MUI_FINISHPAGE_RUN_TEXT "Robz Notes'u aç"
  !undef MUI_FINISHPAGE_SHOWREADME_TEXT
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Masaüstüne kısayol koy"
  !define MUI_FINISHPAGE_LINK "Diğer Robz uygulamaları"
  !define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/kutsalkiremitci/robz-hub"
!macroend
