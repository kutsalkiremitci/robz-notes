// Tanıtım görsellerini üretir:  npm i --no-save playwright-core && node scripts/render-banners.mjs
//   docs/banner-<dil>.png            README'nin en üstü (2560×1280)
//   docs/og-<dil>.png                bağlantı önizlemesi (1200×630)
//   docs/tanitim/<konu>-<dil>.png    README'deki tanıtım ekranları (2400×1200)
// Önce scripts/screenshots.mjs çalıştırılmış olmalı.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const url = (p) => pathToFileURL(join(root, p)).href;
const shot = (t, name) => url(`docs/screenshots/${t.lang}/${name}.png`);
mkdirSync(join(root, "docs", "tanitim"), { recursive: true });

const T = {
  tr: {
    lang: "tr", h1: "Sen görürsün, yayın görmez.", sub: "Rust ile yazılmış, yerel ve açık kaynak not defteri.", you: "Senin ekranın", them: "Yayında görünen",
    secret: ["Şifreyi ört, görmeden kopyala", "Tıklayınca kopyalanır, ekranda hiç okunmaz."],
    pages: ["Bütün notların tek pencerede", "Kategori, renk, yıldız, sabitleme ve hızlı arama."],
    call: ["Oyundan çıkmadan çağır", "Aynı tuşlar getirir, aynı tuşlar kaldırır.", ["Ctrl", "Shift", "Boşluk"]],
  },
  en: {
    lang: "en", h1: "You see it, your stream doesn't.", sub: "A local, open source notepad written in Rust.", you: "Your screen", them: "What the stream shows",
    secret: ["Cover a password, copy it unseen", "One click copies it. It never shows on screen."],
    pages: ["All your notes in one window", "Categories, colours, stars, pins and fast search."],
    call: ["Call it up without leaving the game", "The same keys show it and put it away.", ["Ctrl", "Shift", "Space"]],
  },
};
const css = `
@font-face { font-family: M; src: url(${url("site/assets/fonts/mona-sans-latin-standard-normal.woff2")}); font-weight: 200 900; font-stretch: 75% 125%; }
@font-face { font-family: M; src: url(${url("site/assets/fonts/mona-sans-latin-ext-standard-normal.woff2")}); font-weight: 200 900; font-stretch: 75% 125%; unicode-range: U+0100-0130, U+0132-02BA; }
* { box-sizing: border-box; margin: 0; }
body { position: relative; width: 100vw; height: 100vh; overflow: hidden; background: #000; color: #fff; font: 22px/1.4 M; }
h1, h2 { font-weight: 800; font-stretch: 118%; letter-spacing: -.03em; line-height: 1.02; text-wrap: balance; }
p { color: #b3b3b3; }
.brand { display: flex; align-items: center; gap: 15px; font-size: 27px; font-weight: 750; font-stretch: 108%; }
.scene { position: absolute; overflow: hidden; background: #777; }
.view { position: absolute; inset: 0; }
.world { width: 100%; height: 100%; object-fit: cover; display: block; }
.them { clip-path: inset(0 0 0 var(--cut)); }
.win { position: absolute; border-radius: 10px; box-shadow: 0 0 0 1px #555, 0 24px 60px #0009; }
.cut { position: absolute; top: 0; bottom: 0; left: var(--cut); width: 4px; margin-left: -2px; background: #fff; }
.cut span { position: absolute; left: 50%; bottom: 40px; width: 76px; height: 46px; transform: translateX(-50%); border-radius: 10px; background: repeating-linear-gradient(90deg, #111 0 4px, #0000 4px 11px) center / 26px 20px no-repeat, #fff; }
.tag { position: absolute; z-index: 1; top: 24px; padding: 6px 13px; border-radius: 7px; background: #000; font-size: 17px; font-weight: 600; white-space: nowrap; }
.tag i { display: inline-block; width: 11px; height: 11px; margin-right: 9px; border-radius: 50%; background: #f2555a; }
kbd { display: flex; align-items: end; height: 178px; padding: 16px 20px; border-radius: 15px; background: linear-gradient(#3b3b3b, #2a2a2a); box-shadow: inset 0 1px #555, 0 7px 0 #111; font: 650 25px M; }
`;
const scene = (t, box, win, cut) => `<div class="scene" style="${box};--cut:${cut}">
  <div class="view"><img class="world" src="${url("site/assets/scene.svg")}"><img class="win" style="${win}" src="${shot(t, "06-kucuk-pencere")}"></div>
  <div class="view them"><img class="world" src="${url("site/assets/scene.svg")}"></div>
  <span class="tag" style="left:24px">${t.you}</span><span class="tag" style="right:24px"><i></i>${t.them}</span><div class="cut"><span></span></div></div>`;
const brand = (s = 54) => `<div class="brand"><img src="${url("assets/logo.svg")}" width="${s}" height="${s}">Robz Notes</div>`;

const banner = (t) => `<div style="position:absolute;left:64px;top:64px;width:470px;bottom:60px;display:flex;flex-direction:column">${brand()}
  <h1 style="font-size:68px;margin-top:auto">${t.h1}</h1><p style="margin-top:24px">${t.sub}</p></div>
  ${scene(t, "left:580px;top:0;right:0;bottom:0", "left:56px;top:96px;width:532px", "50%")}`;
const og = (t) => `<div style="position:absolute;left:52px;top:50px;width:440px;bottom:50px;display:flex;flex-direction:column">${brand(50)}
  <h1 style="font-size:60px;margin-top:auto">${t.h1}</h1><p style="margin-top:20px">${t.sub}</p></div>
  ${scene(t, "left:530px;top:0;right:0;bottom:0", "left:48px;top:92px;width:520px", "50%")}`;
const head = ([h, p], style) => `<div style="position:absolute;${style}"><h2 style="font-size:58px">${h}</h2><p style="margin-top:20px;font-size:24px">${p}</p></div>`;
const PANELS = {
  // Örtülü şifre satırı: ekran görüntüsünün ilgili bölümü büyütülür
  sifre: (t) => `<body style="background:#a3a3a3;color:#000"><style>p{color:#222}</style>${head(t.secret, "left:64px;top:64px;width:440px")}
    <div style="position:absolute;left:560px;top:70px;width:700px;height:600px;border-radius:14px 0 0 0;overflow:hidden;box-shadow:0 20px 60px #0006"><img src="${shot(t, "06-kucuk-pencere")}" style="position:absolute;width:980px;left:0;top:-322px"></div>`,
  sayfalar: (t) => `<body style="background:#1a1a1a">${head(t.pages, "left:64px;top:64px;width:400px")}
    <img src="${shot(t, "02-yayin-plani")}" style="position:absolute;left:510px;top:64px;width:960px;border-radius:12px;box-shadow:0 0 0 1px #4a4a4a">`,
  cagir: (t) => `${head(t.call, "left:64px;top:64px;width:470px")}
    <div style="position:absolute;left:620px;top:108px;width:516px;display:grid;grid-template-columns:1fr 1.35fr;gap:14px">${t.call[2].map((k, i) => `<kbd${i === 2 ? ' style="grid-column:1/-1"' : ""}>${k}</kbd>`).join("")}</div>`,
};

const browser = await chromium.launch(process.env.BROWSER ? { executablePath: process.env.BROWSER } : { channel: "chrome" });
const tmp = join(root, "docs", ".render.html");
async function render(html, w, h, scale, file) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: scale });
  writeFileSync(tmp, `<!doctype html><meta charset="utf-8"><style>${css}</style>${html}`);
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(root, "docs", file) });
  await page.close();
  console.log(`docs/${file}`);
}
try {
  for (const [lang, t] of Object.entries(T)) {
    await render(banner(t), 1280, 640, 2, `banner-${lang}.png`);
    await render(og(t), 1200, 630, 1, `og-${lang}.png`);
    for (const [name, panel] of Object.entries(PANELS)) await render(panel(t), 1200, 600, 2, `tanitim/${name}-${lang}.png`);
  }
} finally {
  rmSync(tmp, { force: true });
  await browser.close();
}
