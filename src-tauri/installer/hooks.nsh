; Kurulum sihirbazının iki dildeki metinleri. Windows Türkçeyse Türkçe, değilse İngilizce açılır.
; Dil dosyaları bu dosyadan sonra yüklendiği için dil kodları sayıyla yazılır: 1033 İngilizce, 1055 Türkçe.
BrandingText "Robz Notes ${VERSION}"

LangString rnWelcomeTitle 1033 "Welcome to Robz Notes"
LangString rnWelcomeTitle 1055 "Robz Notes'a hoş geldin"
LangString rnWelcomeText 1033 "Fast, local notes that stay off your stream.$\r$\n$\r$\nWhile you share your screen on Discord or go live with OBS, you see your notes and your viewers don't.$\r$\n$\r$\nSetup takes a few seconds and needs no administrator rights. Your notes stay on this computer.$\r$\n$\r$\nChoose Next to continue."
LangString rnWelcomeText 1055 "Yayında görünmeyen, hızlı ve yerel not defteri.$\r$\n$\r$\nDiscord'da ekran paylaşırken ya da OBS ile yayındayken notlarını sen görürsün, izleyenler görmez.$\r$\n$\r$\nKurulum yönetici izni istemez ve birkaç saniye sürer. Notların yalnızca bu bilgisayarda durur.$\r$\n$\r$\nDevam etmek için İleri'ye bas."
LangString rnFinishTitle 1033 "Robz Notes is ready"
LangString rnFinishTitle 1055 "Robz Notes hazır"
LangString rnFinishText 1033 "To check that hiding works, take a snip with Win+Shift+S while the app is open. If the window is missing from the snip, it is hidden on stream too.$\r$\n$\r$\nCtrl+Shift+Space calls up your notes from anywhere."
LangString rnFinishText 1055 "Gizlemeyi denemek için uygulama açıkken Win+Shift+S ile ekran alıntısı al. Pencere alıntıda yoksa yayında da görünmez.$\r$\n$\r$\nCtrl+Shift+Boşluk notlarını her yerden çağırır."
LangString rnFinishRun 1033 "Open Robz Notes"
LangString rnFinishRun 1055 "Robz Notes'u aç"
LangString rnFinishShortcut 1033 "Add a desktop shortcut"
LangString rnFinishShortcut 1055 "Masaüstüne kısayol koy"
LangString rnFinishLink 1033 "More Robz apps"
LangString rnFinishLink 1055 "Diğer Robz uygulamaları"

!define MUI_WELCOMEPAGE_TITLE "$(rnWelcomeTitle)"
!define MUI_WELCOMEPAGE_TEXT "$(rnWelcomeText)"

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_FINISHPAGE_TITLE "$(rnFinishTitle)"
  !define MUI_FINISHPAGE_TEXT "$(rnFinishText)"
  !define MUI_FINISHPAGE_RUN_TEXT "$(rnFinishRun)"
  !undef MUI_FINISHPAGE_SHOWREADME_TEXT
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "$(rnFinishShortcut)"
  !define MUI_FINISHPAGE_LINK "$(rnFinishLink)"
  !define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/kutsalkiremitci/robz-hub"
!macroend
