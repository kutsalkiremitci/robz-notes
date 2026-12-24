// Uygulamanın ekran görüntülerini alır:  npm run build && npm i --no-save playwright-core && node scripts/screenshots.mjs
//
// Gerçek arayüzü (dist/) tarayıcıda açar, Rust çekirdeğinin yerine örnek veri veren sahte bir köprü koyar.
// Görüntüler Windows'taki durumu gösterir. Çıktı: docs/screenshots/tr ve docs/screenshots/en
// Tarayıcı yolu gerekirse: BROWSER=/yol/chrome
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { demo } from "./demo-data.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const out = join(root, "docs", "screenshots");
if (!existsSync(join(dist, "index.html"))) throw new Error('dist/ yok: önce "npm run build"');
for (const lang of ["tr", "en"]) mkdirSync(join(out, lang), { recursive: true });

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://x").pathname;
  const file = join(dist, path === "/" ? "index.html" : path);
  if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));

function bridge({ notes, categories, settings, last, lang }) {
  const summary = ({ doc, ...rest }) => rest;
  const find = (id) => notes.find((n) => n.id === id);
  const shield = (id) => {
    const want = settings.shield || !!find(id)?.hidden;
    return { want, active: want, support: "full" };
  };
  const commands = {
    get_lang: () => lang,
    boot: () => ({ settings, notes: notes.map(summary), categories, last, updatedFrom: null, paneWorks: true, os: "windows", version: "1.0.2" }),
    list_notes: () => notes.map(summary),
    open_note: ({ id }) => find(id),
    vault_state: () => ({ exists: true, unlocked: false, codesLeft: 5, recovered: false }),
    settle_shield: ({ id }) => shield(id),
    search_notes: ({ query }) => notes.filter((n) => `${n.title} ${n.snippet}`.toLocaleLowerCase("tr").includes(query.toLocaleLowerCase("tr"))).map((n) => n.id),
    save_settings: (a) => void Object.assign(settings, a.settings),
    patch_note: ({ id, patch }) => summary(Object.assign(find(id), { [patch.field]: patch.value })),
    save_note: ({ id }) => summary(find(id)),
  };
  let next = 1;
  const callbacks = new Map(), listeners = new Map();
  commands["plugin:event|listen"] = ({ event, handler }) => (listeners.set(event, handler), handler);
  // Gizli sayfa ayrı panelde açılır, gerçek durumu panel bildirir
  commands.pane_open = ({ id }) => void setTimeout(() => callbacks.get(listeners.get("pane-status"))?.({ event: "pane-status", id: 1, payload: shield(id) }), 250);
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    transformCallback: (fn) => (callbacks.set(next, fn), next++),
    unregisterCallback: () => {},
    convertFileSrc: (id, scheme) => `${scheme}://${id}`,
    invoke: async (name, args) => commands[name]?.(args ?? {}) ?? null,
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
}

const browser = await chromium.launch(process.env.BROWSER ? { executablePath: process.env.BROWSER } : { channel: "chrome" });
const base = { theme: "dark", shield: true, curtain: false, alwaysOnTop: false, shortcut: "Ctrl+Shift+Space", textSize: 17, trashDays: 30, language: "", checkUpdates: true, lockAfter: 5 };

async function shot(lang, name, { last, settings = {}, size = [1120, 740], act } = {}) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, locale: lang === "tr" ? "tr-TR" : "en-GB", timezoneId: "Europe/Istanbul" });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(bridge, { ...demo(lang, Date.now()), lang, settings: { ...base, ...settings }, last });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector(".row[aria-selected=true]", { state: "attached" });
  await page.evaluate(() => document.fonts.ready);
  if (act) await act(page);
  else await page.evaluate(() => document.activeElement?.blur());
  await page.evaluate(() => document.querySelector(".scroller")?.scrollTo(0, 0));
  await page.mouse.move(size[0] - 4, size[1] - 4);
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, lang, `${name}.png`) });
  await page.close();
  if (errors.length) throw new Error(`${lang}/${name}: ${errors.join("; ")}`);
  console.log(`docs/screenshots/${lang}/${name}.png`);
}

async function all(lang) {
  await shot(lang, "01-gizli-sayfa", { last: "valorant" });
  // Sitedeki karşılaştırma: kapak açıkken gizli bir sayfa ve sıradan bir sayfa
  await shot(lang, "07-secili-sayfa", { last: "valorant", settings: { shield: false } });
  await shot(lang, "08-gizleme-kapali", { last: "plan", settings: { shield: false } });
  await shot(lang, "02-yayin-plani", { last: "plan" });
  await shot(lang, "03-hizli-gecis", { last: "plan", act: async (p) => {
    await p.keyboard.press("Control+p");
    await p.waitForSelector(".switcher");
    await p.waitForTimeout(150);
  } });
  await shot(lang, "04-ayarlar", { last: "plan", act: async (p) => {
    await p.keyboard.press("Control+,");
    await p.waitForSelector(".settings");
    await p.evaluate(() => document.activeElement?.blur());
  } });
  await shot(lang, "05-acik-tema", { last: "plan", settings: { theme: "light" } });
  await shot(lang, "09-kilitli-sayfa", { last: "gunluk" });
  // Site ve tanıtım görsellerindeki küçük pencere: yalnızca sayfa
  await shot(lang, "06-kucuk-pencere", { last: "valorant", size: [560, 620] });
  await shot(lang, "10-kucuk-acik", { last: "plan", settings: { shield: false }, size: [560, 620] });
}

try {
  await Promise.all(["tr", "en"].map(all));
} finally {
  await browser.close();
  server.close();
}
