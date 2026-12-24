import raw from "../CHANGELOG.md?raw";
import { h } from "./dom";
import { lang } from "./i18n";

export interface Release {
  version: string;
  date: number | null;
  items: string[];
}

/** Bir sürümün notundan seçili dildeki maddeleri alır. GitHub'dan gelen not da aynı biçimdedir. */
export function noteItems(body: string): string[] {
  const part = body.split(`<!-- ${lang} -->`)[1]?.split(/<!-- (?:tr|en|end) -->/)[0] ?? body;
  return [...part.matchAll(/^- (.+)$/gm)].map((m) => m[1]);
}

export const RELEASES: Release[] = raw
  .split(/^## (?=\d)/m)
  .slice(1)
  .map((s) => {
    const day = s.match(/<!-- date (\d{4})-(\d\d)-(\d\d) -->/);
    return { version: s.slice(0, s.indexOf("\n")).trim(), date: day && new Date(+day[1], +day[2] - 1, +day[3]).getTime(), items: noteItems(s) };
  });

/** Yalnızca `**kalın**` ve `kod` tanınır; not dışarıdan gelebildiği için HTML olarak basılmaz. */
export function noteList(items: string[]) {
  return h("ul", { class: "release-notes" }, ...items.map((line) =>
    h("li", {}, ...line.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((p) =>
      p.startsWith("**") ? h("strong", {}, p.slice(2, -2)) : p.startsWith("`") ? h("kbd", {}, p.slice(1, -1)) : p))));
}
