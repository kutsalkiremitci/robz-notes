import { X } from "lucide";
import { api, type Settings, type ShieldStatus, type VaultState } from "./api";
import { LANGUAGES, fail, flag, h, iconButton } from "./dom";
import { lang, t, type Lang } from "./i18n";

interface Host {
  get: () => Settings;
  status: () => ShieldStatus;
  os: string;
  version: string;
  setLanguage: (language: Settings["language"]) => void;
  update: (change: Partial<Settings>) => Promise<boolean>;
  close: () => void;
  importFiles: () => void;
  backup: () => void;
  vault: { create: () => Promise<boolean>; change: () => Promise<boolean>; renewCodes: () => Promise<boolean> };
  checkUpdate: () => void;
  history: () => void;
}

export function settingsPanel(host: Host): HTMLElement {
  const content = h("div", { class: "settings-body" });

  const set = async (change: Partial<Settings>) => {
    await host.update(change);
    draw();
  };

  const toggle = (label: string, detail: string, key: "shield" | "curtain" | "alwaysOnTop" | "checkUpdates") => {
    const on = host.get()[key];
    return h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, label), h("p", {}, detail)),
      h("button", { type: "button", role: "switch", class: "switch", "data-key": key, "aria-label": label, "aria-checked": String(on), onclick: () => set({ [key]: !on }) }, h("span")));
  };

  function choice<K extends keyof Settings>(label: string, detail: string, key: K, options: [Settings[K], string][]) {
    return h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, label), detail && h("p", {}, detail)),
      h("div", { class: "segments", role: "radiogroup", "aria-label": label },
        ...options.map(([value, name]) =>
          h("button", { type: "button", role: "radio", "data-key": `${key}-${value}`, "aria-checked": String(host.get()[key] === value),
            onclick: () => set({ [key]: value } as Partial<Settings>) }, name))));
  }

  const button = (label: string, detail: string, action: string, run: () => void) =>
    h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, label), h("p", {}, detail)),
      h("button", { type: "button", class: "btn", onclick: run }, action));

  function shieldNote(): string {
    switch (host.status().support) {
      case "full":
        return host.os === "windows"
          ? t("Bu bilgisayarda pencere, OBS ve Discord'un ekran yakalamasında hiç görünmez. Denemek için Win+Shift+S ile ekran alıntısı al: pencere alıntıda yoksa gizleme çalışıyordur.")
          : t("Bu Mac'te pencere ekran yakalamada görünmez. Denemek için Cmd+Shift+3 ile ekran görüntüsü al.");
      case "black":
        return t("Windows'un bu sürümünde pencerenin yeri yayında siyah görünür. Tamamen kaybolması için Windows 10 2004 veya daha yenisi gerekir.");
      case "partial":
        return t("macOS 15 ve sonrasında Apple bu korumayı kısıtladı. Yeni OBS, Zoom ve ekran görüntüsü aracı pencereyi görebilir. Yayındayken aşağıdaki örtüyü ve kısayolu kullan.");
      case "none":
        return t("Linux'ta uygulamalar kendini ekran yakalamadan çıkaramıyor. Yayındayken aşağıdaki örtüyü ve kısayolu kullan. KDE Plasma 6.6 ve sonrasında pencere menüsünden “Ekran kaydından gizle” seçilebilir.");
    }
  }

  function shortcutField() {
    const now = host.get().shortcut;
    const btn: HTMLButtonElement = h("button", { type: "button", class: "btn keys" }, now ? now.replace("Space", t("Boşluk")) : t("Kısayol yok"));
    btn.addEventListener("click", () => {
      btn.textContent = t("Tuşlara bas");
      btn.classList.add("recording");
      const stop = () => {
        document.removeEventListener("keydown", record, true);
        btn.removeEventListener("blur", stop);
        draw();
      };
      const record = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === "Escape") return stop();
        if (["Control", "Shift", "Alt", "Meta", "AltGraph"].includes(e.key)) return;
        const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
        const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : e.code;
        const alone = /^F\d+$/.test(key);
        if (!alone && !mods.some((m) => m !== "Shift")) {
          btn.textContent = t("Ctrl veya Alt ile birlikte bas");
          return;
        }
        stop();
        void set({ shortcut: [...mods, key].join("+") });
      };
      document.addEventListener("keydown", record, true);
      btn.addEventListener("blur", stop);
    });
    return h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, t("Pencereyi göster veya gizle")),
        h("p", {}, t("Başka bir programdayken de çalışır. Notlarını anında çağırır ve kaldırır."))),
      now && h("button", { type: "button", class: "btn small quiet", onclick: () => set({ shortcut: "" }) }, t("Kaldır")),
      btn);
  }

  const language = () =>
    h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, t("Dil")),
        host.get().language && h("button", { type: "button", class: "link", onclick: () => host.setLanguage("") }, t("Sistem dilini kullan"))),
      h("div", { class: "segments", role: "radiogroup", "aria-label": t("Dil") },
        ...(Object.keys(LANGUAGES) as Lang[]).map((code) =>
          h("button", { type: "button", role: "radio", lang: code, "data-key": `language-${code}`, "aria-checked": String(code === lang), onclick: () => host.setLanguage(code) },
            flag(code), LANGUAGES[code]))));

  const section = (title: string, ...rows: (HTMLElement | false)[]) => h("section", {}, h("h2", {}, title), ...rows);

  let vault: VaultState | null = null;
  const loadVault = () => api.vaultState().then((v) => {
    vault = v;
    draw();
  }, fail);
  const vaultButton = (label: string, detail: string, action: string, run: () => Promise<boolean>) =>
    button(label, detail, action, () => void run().then(loadVault, fail));

  function draw() {
    const s = host.get();
    const active = document.activeElement?.getAttribute("data-key");
    content.replaceChildren(
      section(t("Yayında gizleme"),
        toggle(t("Notları yayında gizle"), t("Sen görmeye devam edersin, yayını izleyenler görmez."), "shield"),
        s.shield && choice(t("Ne gizlensin?"), s.scope === "app"
          ? t("Pencere hangi sayfa açık olursa olsun gizlenir.")
          : t("Pencere yayında görünür. Gizlediğin sayfanın içeriğini yalnızca sen görürsün, izleyen başlığını ve “Bu sayfa yayında gizli” yazısını görür."),
          "scope", [["app", t("Tüm uygulama")], ["page", t("Seçtiğim sayfalar")]]),
        h("p", { class: "note" }, shieldNote()),
        h("p", { class: "note" }, t("Dosya seçme pencereleri işletim sistemine aittir ve yayında görünür.")),
        toggle(t("Başka pencereye geçince ört"), t("Notların üstü kapanır, pencereye tıklayınca açılır."), "curtain")),
      section(t("Kilit ve güvenlik"),
        vault !== null && (vault.exists
          ? vaultButton(t("Kilit parolası"), t("Sayfa menüsünden kilitlediğin sayfalar bu parolayla şifrelenir."), t("Parolayı değiştir"), host.vault.change)
          : vaultButton(t("Kilit parolası"), t("Sayfa menüsünden kilitlediğin sayfalar bu parolayla şifrelenir."), t("Parola oluştur"), host.vault.create)),
        !!vault?.exists && vaultButton(t("Kurtarma kodları"), t("Kullanılmamış kod: {0}. Yenileyince eskileri çalışmaz.", vault.codesLeft), t("Kodları yenile"), host.vault.renewCodes),
        choice(t("Kilitli sayfaları kendiliğinden kapat"), t("Uygulamayı bu süre kullanmazsan parola yeniden sorulur."), "lockAfter",
          [[1, t("1 dakika")], [5, t("5 dakika")], [15, t("15 dakika")], [0, t("Uygulama kapanınca")]]),
        h("p", { class: "note" }, host.os === "windows"
          ? t("Bütün notların diskte şifrelidir ve yalnızca bu Windows hesabında açılır. Dosyayı kopyalayan biri okuyamaz. Windows'u sıfırlamadan ya da bilgisayar değiştirmeden önce yedek al.")
          : t("Bütün notların diskte şifrelidir. Bu sistemde anahtar aynı klasörde durur ve yalnızca senin hesabın okuyabilir; önemli sayfaları ayrıca kilitle.")),
        h("p", { class: "note" }, t("Bilgisayarında senin hesabınla çalışan bir virüs açık notlarını yine de görebilir. Kilitli sayfaları kilit kapalıyken okuyamaz, ama kilidi açtığında ekranı ve yazdığın parolayı görebilir."))),
      section(t("Pencere"),
        shortcutField(),
        toggle(t("Her zaman üstte tut"), t("Pencere oyunun ve diğer programların önünde kalır. Tam ekran oyunlarda çalışmayabilir."), "alwaysOnTop")),
      section(t("Görünüm"),
        language(),
        choice(t("Tema"), "", "theme", [["dark", t("Koyu")], ["light", t("Açık")], ["system", t("Sistem")]]),
        choice(t("Yazı boyutu"), "", "textSize", [[15, t("Küçük")], [17, t("Orta")], [20, t("Büyük")]])),
      section(t("Notların"),
        h("p", { class: "note" }, t("Notların yalnızca bu bilgisayarda durur. Hesap ve izleme yoktur, notların internete gönderilmez. Yedek dosyası şifreli değildir, yalnızca kilitli sayfalar içinde de kilitli kalır.")),
        button(t("Yedek al"), t("Tüm sayfalar ve resimler tek dosyaya kaydedilir."), t("Yedek al"), host.backup),
        button(t("İçe aktar"), t("Yedeğini veya sana gönderilen .robznote dosyasını ekler."), t("Dosya seç"), host.importFiles),
        choice(t("Çöpü kendiliğinden boşalt"), "", "trashDays", [[7, t("7 gün")], [30, t("30 gün")], [0, t("Hiçbir zaman")]]),
        button(t("Veri klasörü"), t("Not veritabanının durduğu klasör."), t("Klasörü aç"), () => void api.openDataFolder().catch(fail))),
      section(t("Güncellemeler"),
        toggle(t("Yeni sürümleri denetle"), t("Açılışta ve günde bir kez GitHub'daki sürüm dosyasına bakılır. Notların ya da sana ait bir bilgi gönderilmez."), "checkUpdates"),
        button(t("Güncelleme"), t("Kullandığın sürüm {0}.", host.version), t("Şimdi denetle"), host.checkUpdate),
        button(t("Sürüm geçmişi"), t("Her sürümde neyin değiştiğini gösterir."), t("Geçmişi aç"), host.history)),
      section(t("Kısayollar"),
        h("dl", { class: "keys-list" }, ...([
          [t("Yeni sayfa"), "Ctrl+N"], [t("Sayfaya geç"), "Ctrl+P"], [t("Önceki veya sonraki sayfa"), "Alt+↑ / Alt+↓"], [t("Alt sayfa ekle"), "Ctrl+T"], [t("Alt sayfalar arasında geç"), "Ctrl+Tab"], [t("Ara"), "Ctrl+F"], [t("Tablo, başlık, liste ekle"), "/"],
          [t("Yayında gizle veya göster"), "Ctrl+Shift+H"], [t("Kilitli sayfaları kapat"), "Ctrl+L"], [t("Bağlantı ekle"), "Ctrl+K"], [t("Bağlantıyı aç"), t("Ctrl+tık")],
          [t("Listeyi kapat"), "Ctrl+\\"], [t("Ayarlar"), "Ctrl+,"],
        ] as const).flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, h("kbd", {}, b))]))),
      h("p", { class: "note" }, t("Robz Notes {0}, MIT lisanslı açık kaynak.", host.version)),
    );
    if (active) content.querySelector<HTMLElement>(`[data-key="${active}"]`)?.focus();
  }
  draw();
  void loadVault();

  return h("div", { class: "settings" },
    h("header", {}, h("h1", { class: "grow" }, t("Ayarlar")), iconButton(X, t("Kapat"), host.close, { "data-tip": null })),
    content);
}
