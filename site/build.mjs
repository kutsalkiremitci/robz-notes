// Web sitesini üretir:  node site/build.mjs   ->  site/dist/ (Türkçe) ve site/dist/en/ (İngilizce)
//
// Ek paket gerekmez. Metinler content.mjs'te, ekran görüntüleri docs/screenshots/ içindedir.
// Sürüm ve indirme dosyaları derleme sırasında GitHub'dan okunur, sayfada site.js ile tazelenir. Yayınlanmış sürüm
// yoksa indirme düğmeleri sürümler sayfasına gider.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import content from "./content.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const out = join(here, "dist");
const REPO = "kutsalkiremitci/robz-notes";
const REPO_URL = `https://github.com/${REPO}`;
const SITE = "https://kutsalkiremitci.github.io/robz-notes/";
const FILES = [
  ["Windows", "10, 11", "RobzNotes-Setup.exe"],
  ["Debian, Ubuntu, Mint", ".deb", "RobzNotes-Linux-amd64.deb"],
  ["Fedora, openSUSE", ".rpm", "RobzNotes-Linux-x86_64.rpm"],
  ["Linux", "AppImage", "RobzNotes-Linux-amd64.AppImage"],
  ["macOS", ".dmg", "RobzNotes-macOS.dmg"],
];
const LANGS = [["tr", ""], ["en", "en/"]];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const shape = (v) => Array.isArray(v) ? `[${v.map(shape)}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${k}:${shape(v[k])}`)}}` : typeof v;
if (shape(content.tr) !== shape(content.en)) throw new Error("site/content.mjs: tr ve en aynı alanlara sahip değil");

async function latest() {
  try {
    const headers = { Accept: "application/vnd.github+json", "User-Agent": "robz-notes-site" };
    if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers, signal: AbortSignal.timeout(8000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}
const release = await latest();
const asset = (name) => release?.assets.find((a) => a.name === name);
const href = (name) => asset(name)?.browser_download_url ?? `${REPO_URL}/releases`;
const mb = (bytes, locale) => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / 1048576)} MB`;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "assets", "img"), { recursive: true });
mkdirSync(join(out, "en"), { recursive: true });
cpSync(join(here, "assets"), join(out, "assets"), { recursive: true });
cpSync(join(root, "assets", "logo.svg"), join(out, "assets", "logo.svg"));
cpSync(join(root, "assets", "logo-small.svg"), join(out, "assets", "favicon.svg"));
cpSync(join(root, "assets", "logo-256.png"), join(out, "assets", "apple-touch-icon.png"));
for (const f of ["01-gizli-sayfa", "02-yayin-plani", "05-acik-tema", "06-kucuk-pencere", "07-secili-sayfa", "08-gizleme-kapali", "10-kucuk-acik"]) for (const [l] of LANGS) cpSync(join(root, "docs", "screenshots", l, `${f}.png`), join(out, "assets", "img", l, `${f}.png`));
for (const [l] of LANGS) cpSync(join(root, "docs", `og-${l}.png`), join(out, "assets", "img", `og-${l}.png`));

function page(t, dir) {
  const b = dir ? "../" : "";
  const [other] = LANGS.find(([l]) => l !== t.lang);
  const otherHref = dir ? "../" : "en/";
  const app = (cls) => `<div class="win ${cls}"><picture><source media="(max-width: 700px)" srcset="${b}assets/img/${t.lang}/06-kucuk-pencere.png"><img src="${b}assets/img/${t.lang}/01-gizli-sayfa.png" width="2240" height="1480" alt=""></picture><img class="alt alt-page" src="${b}assets/img/${t.lang}/07-secili-sayfa.png" width="2240" height="1480" alt="" loading="lazy"><picture><source media="(max-width: 700px)" srcset="${b}assets/img/${t.lang}/10-kucuk-acik.png"><img class="alt alt-off" src="${b}assets/img/${t.lang}/08-gizleme-kapali.png" width="2240" height="1480" alt="" loading="lazy"></picture>${cls === "win-them" ? `<div class="pane"><p>${esc(t.scene.pane)}</p></div>` : `<img class="alt alt-sheet" src="${b}assets/img/${t.lang}/01-gizli-sayfa.png" width="2240" height="1480" alt="" loading="lazy">`}</div>`;
  const button = `<a class="btn" href="${href(FILES[0][2])}" data-file="${FILES[0][2]}">${esc(t.download)}</a>`;
  return `<!doctype html>
<html lang="${t.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(t.title)}</title>
<meta name="description" content="${esc(t.description)}">
<meta name="theme-color" content="#000000">
<meta name="color-scheme" content="dark">
<link rel="canonical" href="${SITE}${dir}">
${LANGS.map(([l, d]) => `<link rel="alternate" hreflang="${l}" href="${SITE}${d}">`).join("\n")}
<link rel="alternate" hreflang="x-default" href="${SITE}">
<link rel="icon" href="${b}assets/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${b}assets/apple-touch-icon.png">
<link rel="preload" href="${b}assets/fonts/mona-sans-latin-standard-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${b}assets/site.css">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Robz Notes">
<meta property="og:title" content="${esc(t.title)}">
<meta property="og:description" content="${esc(t.description)}">
<meta property="og:url" content="${SITE}${dir}">
<meta property="og:image" content="${SITE}assets/img/og-${t.lang}.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="${t.locale}">
<meta name="twitter:card" content="summary_large_image">
</head>
<body>
<a class="skip" href="#main">${esc(t.skip)}</a>
<header class="top wrap">
  <a class="brand" href="./"><img src="${b}assets/logo.svg" width="34" height="34" alt="">Robz Notes</a>
  <nav>${t.nav.map(([h, n]) => `<a href="${h}">${esc(n)}</a>`).join("")}<a href="${REPO_URL}">GitHub</a></nav>
  <a class="lang" href="${otherHref}" hreflang="${other}" lang="${other}">${esc(t.otherLang)}</a>
</header>
<main id="main">
  <section class="hero wrap">
    <h1>${esc(t.h1)}</h1>
    <div class="hero-side">
      <p class="lead">${esc(t.lead)}</p>
      <div class="cta">${button}<a class="btn quiet" href="${REPO_URL}">${esc(t.source)}</a></div>
      <p class="facts">${esc(t.facts)} <span data-version>${release ? esc(release.tag_name) : ""}</span></p>
    </div>
  </section>

  <section class="demo wrap" data-mode="app" aria-label="${esc(t.scene.you)}, ${esc(t.scene.them)}">
    <div class="scene">
      <div class="view" role="img" aria-label="${esc(t.scene.windowAlt)}"><img class="world" src="${b}assets/scene.svg" alt="">${app("win-you")}</div>
      <div class="view view-them" aria-hidden="true"><img class="world" src="${b}assets/scene.svg" alt="">${app("win-them")}</div>
      <span class="tag tag-you">${esc(t.scene.you)}</span>
      <span class="tag tag-them"><i></i>${esc(t.scene.them)}</span>
      <div class="cut" aria-hidden="true"><span></span></div>
      <input type="range" min="0" max="100" value="62" step="0.5" aria-label="${esc(t.scene.slider)}">
    </div>
    <div class="modes">
      <fieldset><legend>${esc(t.scene.group)}</legend>
        ${t.scene.modes.map(([id, name], i) => `<label><input type="radio" name="mode" value="${id}"${i ? "" : " checked"}><span>${esc(name)}</span></label>`).join("")}
      </fieldset>
      <div class="mode-text" aria-live="polite">${t.scene.modes.map(([id, , text]) => `<p data-for="${id}">${esc(text)}</p>`).join("")}</div>
      <p class="fine">${esc(t.scene.note)}</p>
    </div>
  </section>

  <section class="split wrap" id="ozellikler">
    <div><h2>${esc(t.secret.title)}</h2><p>${esc(t.secret.text)}</p><p>${esc(t.secret.more)}</p></div>
    <div class="paper">
      <p class="paper-title">${esc(t.secret.page)}</p>
      <dl><dt>${esc(t.secret.user)}</dt><dd>${esc(t.secret.name)}</dd>
      <dt>${esc(t.secret.pass)}</dt><dd><button type="button" class="cover" data-copy="${esc(t.secret.value)}" data-done="${esc(t.secret.copied)}" aria-label="${esc(t.secret.copyLabel)}"></button><span class="hint" role="status">${esc(t.secret.hint)}</span></dd></dl>
    </div>
  </section>

  <section class="split flip wrap">
    <div class="keys" aria-hidden="true">${t.call.keys.map((k, i) => `<kbd class="k${i}">${esc(k)}</kbd>`).join("")}</div>
    <div><h2>${esc(t.call.title)}</h2><p>${esc(t.call.text)}</p></div>
  </section>

  <section class="desk">
    <div class="wrap">
      <div class="desk-head"><h2>${esc(t.editor.title)}</h2>
        <fieldset class="seg"><legend class="sr">${esc(t.editor.theme)}</legend><label><input type="radio" name="theme" value="dark" checked><span>${esc(t.editor.dark)}</span></label><label><input type="radio" name="theme" value="light"><span>${esc(t.editor.light)}</span></label></fieldset></div>
      <div class="shots"><img class="s-dark" src="${b}assets/img/${t.lang}/02-yayin-plani.png" width="2240" height="1480" loading="lazy" alt="${esc(t.editor.alt)}"><img class="s-light" src="${b}assets/img/${t.lang}/05-acik-tema.png" width="2240" height="1480" loading="lazy" alt="${esc(t.editor.altLight)}"></div>
      <dl class="list">${t.editor.items.map(([a, c]) => `<div><dt>${esc(a)}</dt><dd>${esc(c)}</dd></div>`).join("")}</dl>
    </div>
  </section>

  <section class="where wrap" id="nerede">
    <h2>${esc(t.where.title)}</h2><p class="intro">${esc(t.where.lead)}</p>
    <ul>${t.where.rows.map(([os, state, label, text]) => `<li><strong>${esc(os)}</strong><span class="state ${state}"><i aria-hidden="true"></i>${esc(label)}</span><span>${esc(text)}</span></li>`).join("")}</ul>
    <p class="fine">${esc(t.where.test)}</p>
  </section>

  <section class="local wrap">
    <h2>${esc(t.local.title)}</h2>
    <dl class="list two">${[...t.local.yes, ...t.local.no].map(([a, c]) => `<div><dt>${esc(a)}</dt><dd>${esc(c)}</dd></div>`).join("")}</dl>
  </section>

  <section class="get" id="indir">
    <div class="wrap">
      <h2>${esc(t.get.title)}</h2><p class="intro">${esc(t.get.lead)}</p>
      <ul>${FILES.map(([os, kind, name]) => { const a = asset(name); return `<li${release && !a ? ' class="missing"' : ""}><a href="${href(name)}" data-file="${name}"><strong>${esc(os)}</strong><span>${esc(kind)}</span><span class="size" data-missing="${esc(t.get.pending)}">${a ? mb(a.size, t.number) : release ? esc(t.get.pending) : ""}</span></a></li>`; }).join("")}</ul>
      <p><a href="${REPO_URL}/releases">${esc(t.get.all)}</a></p>
    </div>
  </section>

  <section class="faq wrap" id="sss">
    <h2>${esc(t.faqTitle)}</h2>
    <div>${t.faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("")}</div>
  </section>
</main>
<footer class="wrap">
  <a class="brand" href="./"><img src="${b}assets/logo.svg" width="28" height="28" alt="">Robz Notes</a>
  <p>${esc(t.foot.license)}</p>
  <nav><a href="https://kutsalkiremitci.github.io/robz-hub/">${esc(t.foot.family)}</a><a href="https://discord.gg/UyyEn7SHm4">${esc(t.foot.discord)}</a><a href="${REPO_URL}/issues">${esc(t.foot.issues)}</a></nav>
</footer>
<script src="${b}assets/site.js" defer></script>
</body>
</html>
`;
}
for (const [l, dir] of LANGS) writeFileSync(join(out, dir, "index.html"), page(content[l], dir));
writeFileSync(join(out, ".nojekyll"), "");
console.log(`site/dist yazıldı (sürüm: ${release?.tag_name ?? "yok"})`);
