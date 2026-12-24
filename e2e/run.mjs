// Gerçek uygulamayı WebKitWebDriver ile sürer (Linux).
// Önce: npx tauri build --debug --no-bundle
// Sonra: xvfb-run -a npm run e2e
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const binary = resolve(process.env.APP ?? "src-tauri/target/debug/robz-notes");
const shots = process.env.SHOTS;
const home = mkdtempSync(join(tmpdir(), "robz-e2e-"));
const env = { ...process.env, TAURI_AUTOMATION: "true", TAURI_WEBVIEW_AUTOMATION: "true", XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config"), XDG_CACHE_HOME: join(home, "cache") };
const PORT = Number(process.env.PORT ?? 4488);
const CTRL = "\uE009", SHIFT = "\uE008", ENTER = "\uE007", ESC = "\uE00C";

const driver = spawn("WebKitWebDriver", [`--port=${PORT}`], { env, stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let session = "";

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
    await keys(CTRL, ",");
    await click(".segments button", "Seçtiğim sayfalar");
    await until("kapsam", `return document.querySelector('[data-key=scope-page]').ariaChecked === "true"`);
    await click(".settings button", "Kapat");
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
    await click(".menu button", "Kırmızı");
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
    await click(".menu button", "Kırmızı");
    await until("renk köşesi", `return document.querySelector(".dogear[data-color=red]")`);
    await shot("2-editor");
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
    await click(".segments button", "Seçtiğim sayfalar");
    await until("kapsam", `return document.querySelector('[data-key=scope-page]').ariaChecked === "true"`);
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
  async "dar pencere"() {
    await s("POST", "/window/rect", { width: 460, height: 620 });
    await sleep(400);
    await shot("6-dar");
    assert.ok(await js(`return document.documentElement.scrollWidth <= innerWidth`));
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
  await quit();
} finally {
  driver.kill();
  rmSync(home, { recursive: true, force: true });
}
console.log(failed ? `${failed} test kaldı` : "Hepsi geçti");
process.exit(failed ? 1 : 0);
