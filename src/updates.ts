import { listen } from "@tauri-apps/api/event";
import { X } from "lucide";
import logo from "../assets/logo.svg";
import { api, type UpdateInfo } from "./api";
import { RELEASES, noteItems, noteList } from "./changelog";
import { dialog, fail, h, iconButton } from "./dom";
import { t } from "./i18n";

const DOWNLOAD = "https://github.com/kutsalkiremitci/robz-notes/releases/latest";

function frame(label: string, title: string, detail: string, body: HTMLElement[], actions: HTMLElement[] = []) {
  const dlg = dialog(
    h("div", { class: "news" },
      h("header", {},
        h("img", { src: logo, alt: "", width: 52, height: 52 }),
        h("div", { class: "grow" }, h("h1", {}, title), h("p", {}, detail)),
        iconButton(X, t("Kapat"), () => dlg.close(), { "data-tip": null })),
      h("div", { class: "news-body" }, ...body),
      actions.length > 0 && h("div", { class: "actions" }, ...actions)),
    label,
  );
  dlg.classList.add("news-box");
  return dlg;
}

/** Sürüm geçmişi. Güncellemeden sonra kendiliğinden, sonra ayarlardan açılır. */
export function historyBox(current: string, fmt: (t: number) => string, justUpdated = false) {
  frame(
    t("Sürüm geçmişi"),
    justUpdated ? t("Yenilikler") : t("Sürüm geçmişi"),
    justUpdated ? t("Robz Notes {0} sürümüne güncellendi.", current) : t("Kullandığın sürüm {0}.", current),
    RELEASES.map((r, i) =>
      h("details", { class: "release", open: i === 0 },
        h("summary", {}, h("span", { class: "release-version" }, r.version),
          r.version === current && h("span", { class: "release-now" }, t("Yüklü")),
          h("span", { class: "grow" }), r.date !== null && h("time", {}, fmt(r.date))),
        noteList(r.items))),
  );
}

/** Yeni sürümün notları ve kurma düğmesi. `prepare` yazılanları kaydeder; başaramazsa kurulum başlamaz. */
export function updateBox(info: UpdateInfo, current: string, prepare: () => Promise<boolean>) {
  const bar = h("div", { class: "progress", role: "progressbar", "aria-label": t("İndiriliyor"), "aria-valuemin": 0, "aria-valuemax": 100, hidden: true }, h("span"));
  const later = h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, t("Sonra"));
  const go = h("button", { type: "button", class: "btn primary", onclick: () => void install() }, info.canInstall ? t("Güncelle ve yeniden başlat") : t("İndirme sayfasını aç"));
  const items = noteItems(info.notes);
  const dlg = frame(
    t("Güncelleme"),
    t("Yeni sürüm: {0}", info.version),
    t("Kullandığın sürüm {0}.", current),
    [items.length ? noteList(items) : h("p", {}, t("Bu sürümün notu yok."))],
    [bar, later, go],
  );
  go.focus();

  async function install() {
    if (!info.canInstall) {
      dlg.close();
      return void api.openLink(DOWNLOAD).catch(fail);
    }
    if (!(await prepare())) return;
    go.disabled = later.disabled = true;
    go.textContent = t("İndiriliyor");
    bar.hidden = false;
    const stop = await listen<number | null>("update-progress", ({ payload }) => {
      if (payload === null) return;
      bar.setAttribute("aria-valuenow", String(payload));
      (bar.firstElementChild as HTMLElement).style.width = `${payload}%`;
    });
    try {
      await api.installUpdate();
    } catch (e) {
      fail(e);
      go.disabled = later.disabled = false;
      go.textContent = t("Yeniden dene");
      bar.hidden = true;
    } finally {
      stop();
    }
  }
}
