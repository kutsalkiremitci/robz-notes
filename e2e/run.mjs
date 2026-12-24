// Gerçek uygulamayı WebKitWebDriver ile sürer (Linux).
// Önce: npx tauri build --debug --no-bundle
// Sonra: pencere yöneticisi olan bir ekranda (ör. xvfb-run içinde openbox) npm run e2e. xdotool gerekir.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const binary = resolve(process.env.APP ?? "src-tauri/target/debug/robz-notes");
const shots = process.env.SHOTS;
const home = mkdtempSync(join(tmpdir(), "robz-e2e-"));
// Güncelleme denetiminin baktığı sahte sürüm dosyası (yalnızca geliştirme derlemesinde kullanılabilir).
let release = null;
const updates = createServer((_, res) => (release ? res.end(JSON.stringify(release)) : res.writeHead(204).end())).listen(0, "127.0.0.1");
await new Promise((r) => updates.once("listening", r));
const env = { ...process.env, TAURI_AUTOMATION: "true", TAURI_WEBVIEW_AUTOMATION: "true", ROBZ_NOTES_UPDATE_URL: `http://127.0.0.1:${updates.address().port}/latest.json`, XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache"), LC_ALL: process.env.ROBZ_TEST_LOCALE ?? "tr_TR.UTF-8" };
const PORT = Number(process.env.PORT ?? 4488);
const CTRL = "\uE009", SHIFT = "\uE008", ENTER = "\uE007", ESC = "\uE00C";

const driver = spawn("WebKitWebDriver", [`--port=${PORT}`], { env, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let session = "";
let closed = false;

async function wd(method, path, data) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, body: data && JSON.stringify(data), signal: AbortSignal.timeout(15000) });
  const { value } = await res.json();
  if (value?.error) throw new Error(`${path}: ${value.message || value.error}`);
  return value;
}
const s = (method, path, data) => wd(method, `/session/${session}${path}`, data);
const js = (script, ...args) => s("POST", "/execute/sync", { script, args });
const until = async (what, script, ...args) => {
  for (let i = 0; i < 60; i++) {
    const v = await js(script, ...args);
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`Beklenen olmadı: ${what}`);
};
const keys = (...ks) =>
  s("POST", "/actions", { actions: [{ type: "key", id: "k", actions: [...ks.map((value) => ({ type: "keyDown", value })), ...ks.toReversed().map((value) => ({ type: "keyUp", value }))] }] });
const type = async (text) => {
  const actions = [...text].flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]);
  await s("POST", "/actions", { actions: [{ type: "key", id: "k", actions }] });
};
const click = async (css, text) => {
  await until(`${css} ${text ?? ""}`, FIND, css, text ?? null);
  await js(`const el = (() => { ${FIND} })(); el.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true})); el.click();`, css, text ?? null);
};
const FIND = `return [...document.querySelectorAll(arguments[0])].find((e) => !e.closest("[hidden]") && (arguments[1] == null || (e.getAttribute("aria-label") ?? "").startsWith(arguments[1]) || e.textContent.trim().startsWith(arguments[1])));`;
const shot = async (name) => shots && writeFileSync(join(shots, `${name}.png`), Buffer.from(await s("GET", "/screenshot"), "base64"));

async function launch() {
  for (let i = 0; ; i++) {
    try {
      const v = await wd("POST", "/session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary, args: [] } } } });
      session = v.sessionId;
      break;
    } catch (e) {
      if (i > 40) throw e;
      await sleep(150);
    }
  }
  await until("ilk sayfa", `return document.querySelector(".row") && document.querySelector(".prose")`);
}
const quit = () => s("DELETE", "");
const saved = () => sleep(600);
const rows = () => js(`return [...document.querySelectorAll(".row")].map((r) => r.innerText)`);

// ROBZ_NOTES_PANE=1 ile: gizli sayfanın içeriği yayında görünen pencereye hiç girmemeli.
const paneTests = {
  async "gizli sayfa ana pencereden çıkar"() {
    await keys(CTRL, "n");
    await until("başlık odağı", `return document.activeElement.className === "title"`);
    await type("Hesap");
    await keys(ENTER);
    await type("cokgizli");
    await saved();
    // Kapak açıkken (pencere yayındayken) gizlenen sayfa da panele geçmeli.
    await click(".shutter");
    await until("kapak", `return document.querySelector(".shutter").ariaChecked === "false"`);
    await click(".page-actions button", "Bu sayfayı yayında gizle");
    await until("yer tutucu", `return document.querySelector(".empty").innerText.includes("Bu sayfa yayında gizli")`);
    await sleep(1500);
    assert.ok(!(await js(`return document.documentElement.outerHTML`)).includes("cokgizli"));
    assert.ok(!(await js(`return [...document.querySelectorAll("input")].some((i) => i.value.includes("Hesap"))`)));
    assert.match(await js(`return document.querySelector(".row[aria-selected=true]").innerText`), /Hesap/);
  },
  async "içerik arayüze verilmez"() {
    const id = await js(`return document.querySelector(".row[aria-selected=true]").dataset.id`);
    await js(`window.__r = null; window.__TAURI_INTERNALS__.invoke("open_note", {id: arguments[0]}).then(() => (window.__r = "açıldı"), (e) => (window.__r = e))`, id);
    assert.match(await until("yanıt", `return window.__r`), /açılamaz/);
  },
  async "herkese açık sayfa pencerede açılır, gizliye dönünce yine kapanır"() {
    await click(".row", "Buradan başla");
    await until("açık sayfa", `return document.querySelector(".title").value === "Buradan başla" && !document.querySelector(".scroller").hidden`);
    await click(".row", "Hesap");
    await until("yer tutucu", `return !document.querySelector(".empty").hidden && document.querySelector(".title").value === ""`);
  },
  async "gizli sayfanın alt sayfası da gizlidir"() {
    await js(`const id = document.querySelector(".row[aria-selected=true]").dataset.id; window.__c = null; window.__TAURI_INTERNALS__.invoke("create_note", {category: null, parent: id}).then((n) => window.__TAURI_INTERNALS__.invoke("open_note", {id: n.id})).then(() => (window.__c = "açıldı"), (e) => (window.__c = e))`);
    assert.match(await until("yanıt", `return window.__c`), /açılamaz/);
  },
  async "paneldeki sayfa kilitlenince içeriği hemen kapanır"() {
    const main = await s("GET", "/window");
    const pane = (await s("GET", "/window/handles")).find((w) => w !== main);
    await s("POST", "/window", { handle: pane });
    await until("panel içeriği", `return document.querySelector(".prose").textContent.includes("cokgizli")`);
    await s("POST", "/window", { handle: main });
    const lock = async (item) => {
      await js(`document.querySelector(".row[aria-selected=true]").dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 300, clientY: 200}))`);
      await click(".menu button", item);
    };
    await lock("Parolayla kilitle");
    for (const i of [0, 1]) {
      await until("parola alanı", `const f = document.querySelectorAll(".ask input[type=password]")[arguments[0]]; f?.focus(); return f`, i);
      await type("uzunparola");
    }
    await click(".ask button", "Devam et");
    await until("kodlar", `return document.querySelector(".codes")`);
    await click(".keep input");
    await click(".ask button", "Bitti");
    await s("POST", "/window", { handle: pane });
    await until("panel kilitli", `return document.querySelector(".lock-form") && !document.documentElement.outerHTML.includes("cokgizli")`);
    await s("POST", "/window", { handle: main });
    await lock("Kilidi kaldır");
    await until("parola", `const f = document.querySelector(".ask input[type=password]"); f?.focus(); return f`);
    await type("uzunparola");
    await click(".ask button", "Devam et");
    await until("kilit kalktı", `return !document.querySelector(".ask") && !document.querySelector(".row[aria-selected=true]").innerText.includes("Kilitli") && document.querySelector(".toast")?.innerText.includes("Kilit kaldırıldı")`);
  },
  async "gizlilik kalkınca içerik kaybolmadan geri gelir"() {
    await js(`document.querySelector(".row[aria-selected=true]").dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 300, clientY: 200}))`);
    await click(".menu button", "Yayında göster");
    await until("içerik", `return document.querySelector(".prose").textContent === "cokgizli" && !document.querySelector(".scroller").hidden`);
  },
};

const appTests = {
  async "ilk açılışta karşılama sayfası gelir"() {
    assert.equal(await js(`return document.querySelector(".title").value`), "Buradan başla");
    assert.equal(await js(`return document.querySelectorAll(".prose li").length`), 4);
    await shot("1-ilk-acilis");
  },
  async "yeni sayfa yazılır ve biçimlenir"() {
    await keys(CTRL, "n");
    await until("başlık odağı", `return document.activeElement.className === "title"`);
    await type("Oyun hesaplari");
    await keys(ENTER);
    await type("Kullanici kutsal ");
    await keys(CTRL, "b");
    await type("kalin");
    await keys(CTRL, "b");
    await keys(ENTER);
    await click(".toolbar button", "Ortala");
    await type("ortada");
    await saved();
    const html = await js(`return document.querySelector(".prose").innerHTML`);
    assert.match(html, /<strong>kalin<\/strong>/);
    assert.match(html, /text-align: center[^>]*>ortada/);
    assert.match((await rows())[0], /Oyun hesaplari\nKullanici kutsal kalin ortada/);
  },
  async "örtülü metin listeye sızmaz"() {
    await keys(ENTER);
    await click(".toolbar button", "Sola hizala");
    await type("hunter2");
    for (let i = 0; i < 7; i++) await keys(SHIFT, "\uE012");
    await click(".toolbar button", "Seçili metni ört");
    await saved();
    assert.equal(await js(`return document.querySelector(".secret").textContent`), "hunter2");
    assert.ok(!(await rows()).join().includes("hunter2"));
  },
  async "yazı rengi uygulanır"() {
    await keys("\uE010");
    await keys(ENTER);
    await click(".toolbar button", "Yazı rengi");
    await click(".swatch", "Kırmızı");
    await type("onemli");
    await until("renk", `return document.querySelector("[data-ink=red]")?.textContent === "onemli"`);
  },
  async "resim yapıştırılınca saklanır ve görünür"() {
    await js(`
      const c = document.createElement("canvas"); c.width = 320; c.height = 120;
      const g = c.getContext("2d"); g.fillStyle = "#5a7"; g.fillRect(0, 0, 320, 120);
      const bin = atob(c.toDataURL("image/png").split(",")[1]);
      const file = new File([Uint8Array.from(bin, (x) => x.charCodeAt(0))], "a.png", {type: "image/png"});
      const dt = new DataTransfer(); dt.items.add(file);
      const e = new Event("paste", {bubbles: true, cancelable: true});
      Object.defineProperty(e, "clipboardData", {value: dt});
      document.querySelector(".prose").dispatchEvent(e);`);
    await until("resim", `return document.querySelector(".note-img")?.naturalWidth === 320`);
    await saved();
  },
  async "bağlantı eklenir"() {
    await keys("\uE015");
    await keys(CTRL, "k");
    await until("bağlantı kutusu", `return document.activeElement.closest(".form")`);
    await type("notesnook.com");
    await keys(ENTER);
    await until("dış bağlantı", `return document.querySelector('.prose a[href="https://notesnook.com"]')`);
    await keys(CTRL, "k");
    await type("Buradan");
    await keys(ENTER);
    await until("sayfa bağlantısı", `return document.querySelector('.prose a[href^="robz://note/"]')`);
    await saved();
  },
  async "kategori, renk, yıldız ve pin"() {
    await click(".chip");
    await click(".menu button", "Yeni kategori");
    await until("form", `return document.activeElement.closest(".form")`);
    await type("Oyun");
    await click(".swatch", "Mavi");
    await click(".form button", "Kategori ekle");
    await until("kategori", `return document.querySelector(".chip").textContent.includes("Oyun")`);
    await click(".page-actions button", "Yıldızla");
    await click(".page-actions button", "Başa sabitle");
    await until("pin", `return document.querySelector(".list h3").textContent === "Sabitlenenler"`);
    await click(".page-actions button", "Sayfa menüsü");
    await click(".menu button", "Sayfa rengi");
    await click(".swatch", "Kırmızı");
    await until("renk köşesi", `return document.querySelector(".dogear[data-color=red]")`);
    await shot("2-editor");
  },
  async "alt sayfalar sekme olur, listede ayrı satır olmaz"() {
    await keys(CTRL, "t");
    await until("boş alt sayfa", `return document.activeElement.className === "title" && document.activeElement.value === "" && document.querySelectorAll(".tabs [role=tab]").length === 2`);
    await type("Valorant");
    await keys(ENTER);
    await type("altsayfa icerigi");
    await saved();
    await keys(CTRL, "t");
    await until("ikinci", `return document.querySelectorAll(".tabs [role=tab]").length === 3 && document.activeElement.value === ""`);
    await type("Steam");
    await saved();
    assert.equal((await rows()).length, 2);
    assert.match((await rows())[0], /2 alt sayfa/);
    await js(`[...document.querySelectorAll(".tabs [role=tab]")].at(-1).dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, cancelable: true, clientX: 700, clientY: 100}))`);
    await click(".menu button", "Sola taşı");
    await until("sıra", `return [...document.querySelectorAll(".tabs [role=tab]")].map((t) => t.textContent).join() === "Oyun hesaplari,Steam,Valorant"`);
    await shot("7-alt-sayfa");
    await keys(CTRL, "\uE004");
    await until("sonraki sekme", `return document.querySelector(".prose").textContent === "altsayfa icerigi"`);
    await keys(CTRL, "f");
    await type("altsayfa");
    await until("aramada alt sayfa", `return document.querySelector(".row")?.innerText.includes("Oyun hesaplari › Valorant")`);
    await keys(ESC);
    await click(".tabs [role=tab]", "Oyun hesaplari");
    await until("üst sayfa", `return document.querySelector(".title").value === "Oyun hesaplari"`);
  },
  async "kısa açıklama gizlenir"() {
    await click(".page-actions button", "Sayfa menüsü");
    await click(".menu button", "Kısa açıklamayı gizle");
    await until("gizli açıklama", `return document.querySelector(".row").innerText.includes("Kısa açıklama gizli")`);
    assert.ok(!(await rows()).join().includes("Kullanici"));
    assert.match(await js(`return document.querySelector(".prose").textContent`), /Kullanici/);
  },
  async "sayfa sola sürüklenip bırakılır"() {
    const drag = async (row, target, drop = true) => {
      const [a, b] = await js(`return [[".row", arguments[0]], [".nav-item", arguments[1]]].map(([css, text]) => { const r = [...document.querySelectorAll(css)].find((e) => e.textContent.trim().startsWith(text)).getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })`, row, target);
      const move = ([x, y], duration = 0) => ({ type: "pointerMove", x, y, duration });
      const pointer = (...actions) => s("POST", "/actions", { actions: [{ type: "pointer", id: "m", parameters: { pointerType: "mouse" }, actions }] });
      await pointer(move(a), { type: "pointerDown", button: 0 }, move([a[0] - 20, a[1]]), move(b, 100));
      await until("hedef işaretli", `return document.querySelector(".drag-ghost") && document.querySelector(".nav-item.drop")?.textContent.startsWith(arguments[0])`, target);
      if (!drop) await keys(ESC);
      else await shot(`18-surukleme-${target}`);
      await pointer({ type: "pointerUp", button: 0 });
      assert.ok(await js(`return !document.querySelector(".drag-ghost, .drop, .dragging")`));
    };
    const count = (name) => js(`return [...document.querySelectorAll(".nav-item")].find((e) => e.textContent.trim().startsWith(arguments[0])).querySelector(".count")?.textContent ?? "0"`, name);
    const open = await js(`return document.querySelector(".title").value`);
    const [cat, star] = [await count("Oyun"), await count("Yıldızlılar")];
    await drag("Buradan başla", "Oyun", false);
    assert.equal(await count("Oyun"), cat);
    await drag("Buradan başla", "Oyun");
    await until("kategori değişti", `return document.querySelector(".toast")?.innerText.includes("“Oyun” kategorisine taşındı")`);
    assert.equal(await count("Oyun"), String(+cat + 1));
    assert.equal(await js(`return document.querySelector(".title").value`), open);
    await click(".toast button", "Geri al");
    await drag("Buradan başla", "Yıldızlılar");
    await until("yıldızlandı", `return document.querySelector(".toast")?.innerText.includes("Yıldızlandı")`);
    assert.deepEqual([await count("Oyun"), await count("Yıldızlılar")], [cat, String(+star + 1)]);
    await click(".toast button", "Geri al");
    await drag("Buradan başla", "Çöp");
    await until("çöpe gitti", `return ![...document.querySelectorAll(".row")].some((r) => r.innerText.includes("Buradan başla"))`);
    await click(".toast button", "Geri al");
    await until("geri geldi", `return [...document.querySelectorAll(".row")].some((r) => r.innerText.includes("Buradan başla")) && document.querySelector(".title").value === "Buradan başla"`);
    await click(".row", open);
    await until("önceki sayfa", `return document.querySelector(".title").value === arguments[0]`, open);
    assert.equal(await count("Yıldızlılar"), star);
  },
  async "RGB ile özel kategori rengi"() {
    await click(".nav-head button", "Yeni kategori");
    await until("form", `return document.activeElement.closest(".form")`);
    await type("Ozel");
    await click(".swatch", "Özel renk");
    await js(`const set = (i, v) => { const r = document.querySelectorAll(".channel input[type=range]")[i]; r.value = v; r.dispatchEvent(new Event("input", {bubbles: true})); }; set(0, 255); set(1, 0); set(2, 128);`);
    assert.equal(await js(`return document.querySelector(".rgb-end input").value`), "#ff0080");
    await shot("8-rgb");
    await click(".form button", "Kategori ekle");
    await until("renk", `return [...document.querySelectorAll(".nav-item .dot")].some((d) => getComputedStyle(d).backgroundColor === "rgb(255, 0, 128)")`);
  },
  async "eğik çizgi menüsü, tablo ve markdown"() {
    await keys(CTRL, "n");
    await until("yeni sayfa", `return document.querySelector(".title").value === "" && document.activeElement.className === "title" && !document.querySelector(".prose").textContent`);
    await type("Zengin");
    await keys(ENTER);
    await type("/tablo");
    await until("menü", `return document.querySelector(".slash button")`);
    await keys(ENTER);
    await until("tablo", `return document.querySelectorAll(".prose table tr").length === 3`);
    await type("ad");
    await click(".context-bar button", "Satır ekle");
    await until("satır", `return document.querySelectorAll(".prose table tr").length === 4`);
    await js(`document.querySelector(".prose").focus()`);
    await keys(CTRL, "\uE010");
    for (let i = 0; i < 14; i++) await keys("\uE015");
    const md = "## Baslik\n\n- [x] bitti\n- [ ] kaldi\n\n**kalin** ve [site](https://ornek.com)\n\n![x](https://ornek.com/a.png)\n\n> alinti\n\n" + Array.from({ length: 40 }, (_, i) => `${i + 1}. satir`).join("\n");
    await js(`const dt = new DataTransfer(); dt.setData("text/plain", arguments[0]); const e = new Event("paste", {bubbles: true, cancelable: true}); Object.defineProperty(e, "clipboardData", {value: dt}); document.querySelector(".prose").dispatchEvent(e);`, md);
    await until("markdown", `const p = document.querySelector(".prose"); return p.querySelector("h2")?.textContent === "Baslik" && p.querySelectorAll("li[data-checked]").length === 2 && p.querySelector("blockquote") && p.querySelector('a[href="https://ornek.com"]')`);
    assert.equal(await js(`return document.querySelectorAll(".prose .note-img").length`), 0);
    await until("yukarı çık", `const s = document.querySelector(".scroller"); s.scrollTop = 9999; return document.querySelector(".to-top.on")`);
    await shot("9-zengin");
    await click(".to-top");
    await until("en üst", `return document.querySelector(".scroller").scrollTop === 0`);
    await saved();
    await shot("10-tablo");
    await click(".page-actions button", "Sayfa menüsü");
    await click(".menu button", "Çöpe taşı");
    await click(".nav-item", "Çöp");
    await click(".list-head button", "Çöpü boşalt");
    await click(".ask button", "Çöpü boşalt");
    await until("çöp boş", `return !document.querySelector(".row")`);
    await click(".nav-item", "Tüm sayfalar");
    await click(".row", "Oyun hesaplari");
    await until("geri", `return document.querySelector(".title").value === "Oyun hesaplari"`);
  },
  async "arama ve hızlı geçiş"() {
    await keys(CTRL, "f");
    await type("KULLANICI");
    await until("sonuç", `return document.querySelectorAll(".row").length === 1`);
    await keys(ESC);
    await until("liste", `return document.querySelectorAll(".row").length === 2`);
    await keys(CTRL, "p");
    await type("buradan");
    await until("öneri", `return document.querySelectorAll(".switcher button").length >= 1`);
    await sleep(100);
    await shot("3-hizli-gecis");
    await keys(ENTER);
    await until("geçiş", `return document.querySelector(".title").value === "Buradan başla"`);
  },
  async "sayfa bazlı gizleme seçilir"() {
    await keys(CTRL, ",");
    await click("[data-key=shield]");
    await until("pencere yayında", `return document.querySelector("[data-key=shield]").ariaChecked === "false"`);
    await sleep(200);
    await shot("4-ayarlar");
    await click(".settings button", "Kapat");
    await click(".row", "Oyun hesaplari");
    await until("oyun sayfası", `return document.querySelector(".title").value === "Oyun hesaplari"`);
    await click(".page-actions button", "Bu sayfayı yayında gizle");
    await until("gizli satır", `return document.querySelector(".row").innerText.includes("İçeriği listede gösterilmez")`);
    assert.ok(!(await rows()).join().includes("Kullanici"));
    // Linux gizlemeyi desteklemez; uygulama bunu saklamamalı.
    assert.match(await js(`return document.querySelector(".shutter").innerText`), /Yayında görünüyor/);
  },
  async "açık tema"() {
    await keys(CTRL, ",");
    await click(".segments button", "Açık");
    await click(".settings button", "Kapat");
    await until("tema", `return document.documentElement.dataset.theme === "light"`);
    await shot("5-acik-tema");
    await keys(CTRL, ",");
    await click(".segments button", "Koyu");
    await click(".settings button", "Kapat");
  },
  async "dil değişince her şey çevrilir ve ayarlar açık kalır"() {
    await keys(CTRL, ",");
    await click(".segments button", "English");
    await until("İngilizce", `return document.documentElement.lang === "en" && document.querySelector(".settings h1")?.textContent === "Settings"`);
    await sleep(300);
    await shot("11-english");
    await click(".settings button", "Close");
    await shot("12-english-editor");
    // Kullanıcının kendi yazdığı ve ürün adları dışında Türkçe metin kalmamalı.
    const left = await js(`return [...document.querySelectorAll("button, h1, h2, h3, [aria-label], [placeholder]")].flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("placeholder"), e.children.length ? null : e.textContent]).filter((x) => x && /[çğıöşüÇĞİÖŞÜ]/.test(x))`);
    assert.deepEqual(left, []);
    await click(".rail-end button", "Language");
    await click(".menu button", "Türkçe");
    await until("Türkçe", `return document.documentElement.lang === "tr" && document.querySelector(".title")?.value === "Oyun hesaplari"`);
  },
  async "çöpe taşınır, geri alınır, kalıcı silinir"() {
    await keys(CTRL, "n");
    await until("yeni sayfa", `return document.querySelector(".title").value === "" && document.activeElement.className === "title"`);
    await type("Silinecek");
    await saved();
    for (const last of ["Geri al", "Kalıcı sil"]) {
      await click(".page-actions button", "Sayfa menüsü");
      await click(".menu button", "Çöpe taşı");
      await until("listeden çıktı", `return ![...document.querySelectorAll(".row")].some((r) => r.innerText.includes("Silinecek"))`);
      await click(".nav-item", "Çöp");
      await click(".row", "Silinecek");
      await click(".banner button", last);
      if (last === "Geri al") await until("geri geldi", `return document.querySelector(".banner").hidden && [...document.querySelectorAll(".row")].some((r) => r.innerText.includes("Silinecek"))`);
    }
    await click(".ask button", "Kalıcı sil");
    await until("çöp boş", `return !document.querySelector(".row")`);
  },
  async "yeniden açılınca her şey yerinde"() {
    await click(".nav-item", "Tüm sayfalar");
    await click(".row", "Oyun hesaplari");
    await until("sayfa", `return document.querySelector(".title").value === "Oyun hesaplari"`);
    await quit();
    await launch();
    await until("aynı sayfa", `return document.querySelector(".title").value === "Oyun hesaplari"`);
    await until("resim", `return document.querySelector(".note-img")?.naturalWidth === 320`);
    const html = await js(`return document.querySelector(".prose").innerHTML`);
    for (const part of ["<strong>kalin", "hunter2", "data-ink=\"red\"", "https://notesnook.com"]) assert.ok(html.includes(part), part);
    assert.equal(await js(`return document.querySelectorAll(".row").length`), 2);
  },
  async "sayfa parolayla kilitlenir, kodla kurtarılır"() {
    const pass = async (i, text) => { await js(`document.querySelectorAll(".ask input[type=password]")[arguments[0]].focus()`, i); await type(text); };
    await click(".row", "Oyun hesaplari");
    await until("sayfa", `return document.querySelector(".title").value === "Oyun hesaplari"`);
    await click(".page-actions button", "Sayfa menüsü");
    await click(".menu button", "Parolayla kilitle");
    await until("parola kutusu", `return document.activeElement.closest(".ask")`);
    await type("uzunparola");
    await pass(1, "baskaparola");
    await click(".ask button", "Devam et");
    await until("uyarı", `return document.querySelector(".ask .warn")?.textContent === "Parolalar aynı değil."`);
    await js(`document.querySelectorAll(".ask input")[1].value = ""`);
    await js(`document.querySelectorAll(".ask input")[0].value = ""`);
    await pass(0, "uzunparola");
    await pass(1, "uzunparola");
    await click(".ask button", "Devam et");
    await until("kodlar", `return document.querySelectorAll(".codes li").length === 5`);
    const codes = await js(`return [...document.querySelectorAll(".codes code")].map((c) => c.textContent)`);
    await keys(ESC);
    assert.ok(await js(`return document.querySelector(".codes") && document.querySelector(".ask .primary").disabled`));
    await shot("15-kodlar");
    await click(".keep input");
    await click(".ask button", "Bitti");
    // Kilitlenen sayfa hemen kapanır ve parola sorar.
    await until("hemen kapandı", `return document.activeElement.closest(".lock-form") && document.querySelector(".scroller").hidden`);
    assert.ok(!(await js(`return document.documentElement.outerHTML`)).includes("hunter2"));
    await type("uzunparola");
    await keys(ENTER);
    await until("kilitli satır", `return document.querySelector(".row[aria-selected=true] .row-text").textContent !== "" && document.querySelector('.page-actions [aria-label^="Şimdi kilitle"]')`);
    assert.equal(await js(`return document.querySelector(".note-img").naturalWidth`), 320);
    await js(`document.querySelector(".prose").focus()`);
    await keys(CTRL, "\uE010");
    await type("kilitliyken");
    await keys(CTRL, "l");
    await until("kilit formu", `return document.querySelector(".lock-form") && document.querySelector(".scroller").closest("[hidden]")`);
    assert.ok(!(await js(`return document.documentElement.outerHTML`)).includes("hunter2"));
    await shot("16-kilitli");
    await until("odak", `return document.activeElement.closest(".lock-form")`);
    await type("yanlisparola");
    await keys(ENTER);
    await until("yanlış", `return !document.querySelector(".lock-form .warn").hidden`);
    await js(`document.querySelector(".lock-form input").select()`);
    await type(codes[3].toLowerCase());
    await keys(ENTER);
    await until("yeni parola", `return document.querySelector(".ask h2")?.textContent === "Yeni parola seç"`);
    await pass(0, "yeniparola");
    await pass(1, "yeniparola");
    await click(".ask .primary");
    await until("içerik", `return !document.querySelector(".ask") && document.querySelector(".prose").textContent.includes("hunter2") && document.querySelector(".prose").textContent.includes("kilitliyken")`);
    await keys(CTRL, "l");
    await until("yine kilitli", `return document.activeElement.closest(".lock-form")`);
    await type("yeniparola");
    await keys(ENTER);
    await until("açıldı", `return document.querySelector(".prose").textContent.includes("hunter2") && !document.querySelector(".scroller").hidden`);
    await keys(CTRL, ",");
    await until("güvenlik", `const b = [...document.querySelectorAll(".settings h2")].find((h) => h.textContent === "Kilit ve güvenlik"); b?.scrollIntoView(); return b && document.querySelector(".settings").innerText.includes("Kullanılmamış kod: 4")`);
    await sleep(150);
    await shot("17-guvenlik");
    await click(".settings button", "Kapat");
    await click(".page-actions button", "Sayfa menüsü");
    await click(".menu button", "Kilidi kaldır");
    await until("kilitsiz", `return !document.querySelector('.page-actions [aria-label^="Şimdi kilitle"]') && !document.querySelector(".scroller").hidden`);
  },
  async "yeni sürüm bildirilir ve notları gösterilir"() {
    await keys(CTRL, ",");
    await click(".settings button", "Şimdi denetle");
    await until("güncel", `return document.querySelector(".toast")?.innerText.includes("En yeni sürümü")`);
    release = { version: "9.9.9", notes: "<!-- tr -->\n- **Hızlı.** Daha `hızlı` <img src=x>.\n\n<!-- en -->\n- **Fast.** English.\n<!-- end -->", platforms: { "linux-x86_64": { url: "https://ornek.com/a", signature: "x" } } };
    await click(".settings button", "Şimdi denetle");
    await until("yeni sürüm", `return document.querySelector(".news h1")?.textContent === "Yeni sürüm: 9.9.9"`);
    assert.equal(await js(`return document.querySelector(".release-notes").textContent`), "Hızlı. Daha hızlı <img src=x>.");
    assert.equal(await js(`return document.querySelectorAll(".release-notes img").length`), 0);
    await sleep(200);
    await shot("13-guncelleme");
    await click(".news button", "Sonra");
    await click(".settings button", "Kapat");
    await until("bildirim", `return !document.querySelector(".nav-item.update").hidden`);
  },
  async "güncellemeden sonra yenilikler bir kez açılır"() {
    await quit();
    // Aynı adımda eski sürümün şifresiz dosyası da sınanır: açılışta şifreli hâline taşınmalı.
    const dir = join(home, "data", "com.robz.notes");
    for (const f of readdirSync(dir).filter((f) => f.startsWith("notes."))) rmSync(join(dir, f));
    const db = new DatabaseSync(join(dir, "notes.db"));
    db.exec(`CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, created INTEGER NOT NULL);
      CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', search TEXT NOT NULL DEFAULT '',
        category TEXT REFERENCES categories(id) ON DELETE SET NULL, color TEXT, starred INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, trashed INTEGER);
      CREATE TABLE images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
      CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO kv VALUES ('welcomed', '1'), ('version', '0.0.9'), ('settings', '{"language":"tr"}');
      INSERT INTO notes (id, title, doc, body, search, created, updated) VALUES ('eski', 'Eski not', '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"eskiicerik"}]}]}', 'eskiicerik', 'eski not eskiicerik', 1, 1);`);
    db.close();
    await launch();
    await until("yenilikler", `return document.querySelector(".news h1")?.textContent === "Yenilikler"`);
    assert.ok(await js(`return document.querySelectorAll(".release-notes li").length > 3 && document.querySelector(".release-now")`));
    assert.equal(await js(`return document.querySelector(".prose").textContent`), "eskiicerik");
    assert.ok(!readdirSync(dir).some((f) => f.startsWith("notes.") && readFileSync(join(dir, f)).includes("eskiicerik")));
    await sleep(200);
    await shot("14-yenilikler");
    await quit();
    await launch();
    await sleep(500);
    assert.equal(await js(`return document.querySelector(".news")`), null);
  },
  async "dar pencere"() {
    await s("POST", "/window/rect", { width: 460, height: 620 });
    await sleep(400);
    await shot("6-dar");
    assert.ok(await js(`return document.documentElement.scrollWidth <= innerWidth`));
  },
  async "dil değiştikten sonra pencere kapanabilir"() {
    await js(`window.__TAURI_INTERNALS__.invoke("get_settings").then((s) => window.__TAURI_INTERNALS__.invoke("save_settings", {settings: {...s, language: "en"}})).then(() => location.reload())`);
    await until("İngilizce", `return document.documentElement.lang === "en" && document.querySelector(".row")`);
    await sleep(300);
    execFileSync("xdotool", ["key", "alt+F4"], { env });
    await sleep(1500);
    await assert.rejects(js(`return 1`));
    closed = true;
  },
};

let failed = 0;
try {
  await launch();
  for (const [name, run] of Object.entries(process.env.ROBZ_NOTES_PANE === "1" ? paneTests : appTests)) {
    try {
      await run();
      console.log(`  geçti  ${name}`);
    } catch (e) {
      failed++;
      console.log(`  KALDI  ${name}\n         ${e.message}`);
      await shot(`hata-${failed}`).catch(() => {});
    }
  }
  if (!closed) await quit();
} finally {
  driver.kill();
  updates.close();
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
console.log(failed ? `${failed} test kaldı` : "Hepsi geçti");
process.exit(failed ? 1 : 0);
