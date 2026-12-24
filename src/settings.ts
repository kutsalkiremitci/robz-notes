import { X } from "lucide";
import { api, type Settings, type ShieldStatus } from "./api";
import { fail, h, iconButton } from "./dom";

interface Host {
  get: () => Settings;
  status: () => ShieldStatus;
  os: string;
  version: string;
  update: (change: Partial<Settings>) => Promise<boolean>;
  close: () => void;
  importFiles: () => void;
  backup: () => void;
}

export function settingsPanel(host: Host): HTMLElement {
  const content = h("div", { class: "settings-body" });

  const set = async (change: Partial<Settings>) => {
    await host.update(change);
    draw();
  };

  const toggle = (label: string, detail: string, key: "shield" | "curtain" | "alwaysOnTop") => {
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
          ? "Bu bilgisayarda pencere, OBS ve Discord'un ekran yakalamasında hiç görünmez. Denemek için Win+Shift+S ile ekran alıntısı al: pencere alıntıda yoksa gizleme çalışıyordur."
          : "Bu Mac'te pencere ekran yakalamada görünmez. Denemek için Cmd+Shift+3 ile ekran görüntüsü al.";
      case "black":
        return "Windows'un bu sürümünde pencerenin yeri yayında siyah görünür. Tamamen kaybolması için Windows 10 2004 veya daha yenisi gerekir.";
      case "partial":
        return "macOS 15 ve sonrasında Apple bu korumayı kısıtladı. Yeni OBS, Zoom ve ekran görüntüsü aracı pencereyi görebilir. Yayındayken aşağıdaki örtüyü ve kısayolu kullan.";
      case "none":
        return "Linux'ta uygulamalar kendini ekran yakalamadan çıkaramıyor. Yayındayken aşağıdaki örtüyü ve kısayolu kullan. KDE Plasma 6.6 ve sonrasında pencere menüsünden “Ekran kaydından gizle” seçilebilir.";
    }
  }

  function shortcutField() {
    const now = host.get().shortcut;
    const btn: HTMLButtonElement = h("button", { type: "button", class: "btn keys" }, now ? now.replace("Space", "Boşluk") : "Kısayol yok");
    btn.addEventListener("click", () => {
      btn.textContent = "Tuşlara bas";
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
          btn.textContent = "Ctrl veya Alt ile birlikte bas";
          return;
        }
        stop();
        void set({ shortcut: [...mods, key].join("+") });
      };
      document.addEventListener("keydown", record, true);
      btn.addEventListener("blur", stop);
    });
    return h("div", { class: "setting" },
      h("div", { class: "grow" }, h("div", { class: "setting-name" }, "Pencereyi göster veya gizle"),
        h("p", {}, "Başka bir programdayken de çalışır. Notlarını anında çağırır ve kaldırır.")),
      now && h("button", { type: "button", class: "btn small quiet", onclick: () => set({ shortcut: "" }) }, "Kaldır"),
      btn);
  }

  const section = (title: string, ...rows: (HTMLElement | false)[]) => h("section", {}, h("h2", {}, title), ...rows);

  function draw() {
    const s = host.get();
    const active = document.activeElement?.getAttribute("data-key");
    content.replaceChildren(
      section("Yayında gizleme",
        toggle("Notları yayında gizle", "Sen görmeye devam edersin, yayını izleyenler görmez.", "shield"),
        s.shield && choice("Ne gizlensin?", s.scope === "app"
          ? "Pencere hangi sayfa açık olursa olsun gizlenir."
          : "Pencere yayında görünür. Gizlediğin sayfanın içeriğini yalnızca sen görürsün, izleyen başlığını ve “Bu sayfa yayında gizli” yazısını görür.",
          "scope", [["app", "Tüm uygulama"], ["page", "Seçtiğim sayfalar"]]),
        h("p", { class: "note" }, shieldNote()),
        h("p", { class: "note" }, "Dosya seçme pencereleri işletim sistemine aittir ve yayında görünür."),
        toggle("Başka pencereye geçince ört", "Notların üstü kapanır, pencereye tıklayınca açılır.", "curtain")),
      section("Pencere",
        shortcutField(),
        toggle("Her zaman üstte tut", "Pencere oyunun ve diğer programların önünde kalır. Tam ekran oyunlarda çalışmayabilir.", "alwaysOnTop")),
      section("Görünüm",
        choice("Tema", "", "theme", [["dark", "Koyu"], ["light", "Açık"], ["system", "Sistem"]]),
        choice("Yazı boyutu", "", "textSize", [[15, "Küçük"], [17, "Orta"], [20, "Büyük"]])),
      section("Notların",
        h("p", { class: "note" }, "Notların yalnızca bu bilgisayarda durur. Hesap ve izleme yoktur, uygulama internete bir şey göndermez. Dosya şifreli değildir: bilgisayarına erişebilen biri okuyabilir."),
        button("Yedek al", "Tüm sayfalar ve resimler tek dosyaya kaydedilir.", "Yedek al", host.backup),
        button("İçe aktar", "Yedeğini veya sana gönderilen .robznote dosyasını ekler.", "Dosya seç", host.importFiles),
        choice("Çöpü kendiliğinden boşalt", "", "trashDays", [[7, "7 gün"], [30, "30 gün"], [0, "Hiçbir zaman"]]),
        button("Veri klasörü", "Not veritabanının durduğu klasör.", "Klasörü aç", () => void api.openDataFolder().catch(fail))),
      section("Kısayollar",
        h("dl", { class: "keys-list" }, ...([
          ["Yeni sayfa", "Ctrl+N"], ["Sayfaya geç", "Ctrl+P"], ["Önceki veya sonraki sayfa", "Alt+↑ / Alt+↓"], ["Alt sayfa ekle", "Ctrl+T"], ["Alt sayfalar arasında geç", "Ctrl+Tab"], ["Ara", "Ctrl+F"], ["Tablo, başlık, liste ekle", "/"],
          ["Yayında gizle veya göster", "Ctrl+Shift+H"], ["Bağlantı ekle", "Ctrl+K"], ["Bağlantıyı aç", "Ctrl+tık"],
          ["Listeyi kapat", "Ctrl+\\"], ["Ayarlar", "Ctrl+,"],
        ] as const).flatMap(([a, b]) => [h("dt", {}, a), h("dd", {}, h("kbd", {}, b))]))),
      h("p", { class: "note" }, `Robz Notes ${host.version}, MIT lisanslı açık kaynak.`),
    );
    if (active) content.querySelector<HTMLElement>(`[data-key="${active}"]`)?.focus();
  }
  draw();

  return h("div", { class: "settings" },
    h("header", {}, h("h1", { class: "grow" }, "Ayarlar"), iconButton(X, "Kapat", host.close, { "data-tip": null })),
    content);
}
