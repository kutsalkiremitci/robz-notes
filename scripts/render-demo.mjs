// README'nin hareketli tanıtımını üretir:  node site/build.mjs && npm i --no-save playwright-core && node scripts/render-demo.mjs
// Sitedeki karşılaştırmayı kare kare çeker. Çıktı: docs/demo-<dil>.gif (ffmpeg gerekir)
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FPS = 15;
const ease = (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2);
// [kip, başlangıç çizgisi, bitiş çizgisi, süre (sn)]
const STEPS = [
  ["app", 90, 90, 0.8], ["app", 90, 12, 1.8], ["app", 12, 12, 0.9], ["app", 12, 56, 1.1], ["app", 56, 56, 0.8],
  ["page", 56, 56, 2.2], ["page", 56, 90, 1.1],
];
const browser = await chromium.launch(process.env.BROWSER ? { executablePath: process.env.BROWSER } : { channel: "chrome" });
async function demo(lang, path) {
  const work = mkdtempSync(join(tmpdir(), "robz-demo-"));
  const page = await browser.newPage({ viewport: { width: 1008, height: 900 } });
  await page.goto(pathToFileURL(join(root, "site", "dist", path, "index.html")).href);
  // Çizgi site.js yerine buradan sürülür; seçenekler görünsün diye altındaki satır da çekilir
  await page.addStyleTag({ content: ".modes .fine, .mode-text { display: none !important } .demo { padding-bottom: 16px }" });
  await page.evaluate(async () => {
    document.querySelectorAll(".demo img").forEach((i) => (i.loading = "eager"));
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll(".demo img")].map((i) => i.decode().catch(() => {})));
  });
  let n = 0;
  for (const [mode, from, to, seconds] of STEPS) {
    const count = Math.round(seconds * FPS);
    for (let i = 1; i <= count; i++) {
      await page.evaluate(([mode, cut]) => {
        const demo = document.querySelector(".demo");
        demo.dataset.mode = mode;
        demo.querySelector(`input[value=${mode}]`).checked = true;
        demo.querySelector(".scene").style.setProperty("--cut", `${cut}%`);
      }, [mode, from + (to - from) * ease(i / count)]);
      await page.locator(".demo").screenshot({ path: join(work, `${String(n++).padStart(4, "0")}.jpg`), type: "jpeg", quality: 95 });
    }
  }
  await page.close();
  const out = join(root, "docs", `demo-${lang}.gif`);
  const run = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", FPS, "-i", join(work, "%04d.jpg"), "-vf",
    "scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", out].map(String), { stdio: "inherit" });
  rmSync(work, { recursive: true, force: true });
  if (run.status !== 0) throw new Error("ffmpeg çalışmadı");
  console.log(`docs/demo-${lang}.gif, ${n} kare`);
}
try {
  await Promise.all([demo("tr", ""), demo("en", "en")]);
} finally {
  await browser.close();
}
