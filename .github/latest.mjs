// Uygulamanın güncelleme denetiminde baktığı latest.json dosyasını yazar.
// Kullanım: node .github/latest.mjs <sürüm> <not dosyası> <klasör>
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [version, notesFile, dir] = process.argv.slice(2);
const FILES = {
  "windows-x86_64": "RobzNotes-Setup.exe",
  "linux-x86_64": "RobzNotes-Linux-amd64.AppImage",
  "darwin-x86_64": "RobzNotes-macOS.app.tar.gz",
  "darwin-aarch64": "RobzNotes-macOS.app.tar.gz",
};
const platforms = Object.fromEntries(
  Object.entries(FILES).map(([target, file]) => [
    target,
    {
      url: `https://github.com/kutsalkiremitci/robz-notes/releases/download/v${version}/${file}`,
      signature: readFileSync(join(dir, `${file}.sig`), "utf8").trim(),
    },
  ]),
);
writeFileSync(join(dir, "latest.json"), JSON.stringify({ version, notes: readFileSync(notesFile, "utf8").trim(), pub_date: new Date().toISOString(), platforms }, null, 2));
