import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/atkinson-hyperlegible-mono";
import "./style.css";
import { emitTo, listen, once } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, ALargeSmall, ArrowLeft, ArrowRight, ArrowUp, Baseline, Bold, CalendarPlus, ChevronDown, ChevronLeft, CircleArrowUp,
  Clipboard, Code, Copy, EllipsisVertical, ExternalLink, EyeOff, Files, FilePlus2, Folder, Heading1, Heading2, Heading3, Highlighter, ImagePlus,
  Italic, Link, List, ListCollapse, MessageSquareOff, Minus, RemoveFormatting, SquareArrowOutUpRight, SquareCode, Subscript, Superscript, Table,
  ListChecks, ListOrdered, LockKeyhole, LockKeyholeOpen, PanelLeft, Pilcrow, Pin, Plus, Quote, Redo2, RotateCcw, Scissors, Search,
  Settings as Cog, Share2, Star, Strikethrough, Tag, Trash2, Underline, Undo2, Unlink, X, type IconNode,
} from "lucide";
import {
  IS_PANE, api, type Boot, type Category, type Color, type Patch, type Settings, type ShieldStatus, type Summary, type UpdateInfo,
} from "./api";
import { LANGUAGES, closePopover, flag, colorField, confirmBox, dialog, dot, fail, h, icon, iconButton, initTips, menu, pickColor, popover, setColor, toast, watchLayers, type Item } from "./dom";
import { NOTE_LINK, SIZES, createEditor, type Block, type Size } from "./editor";
import { lang, t, type Lang } from "./i18n";
import { settingsPanel } from "./settings";
import { historyBox, updateBox } from "./updates";
import { vaultFlows } from "./vault";

type View = { kind: "all" | "starred" | "hidden" | "trash" } | { kind: "category"; id: string };

const PAGE_SIZE = 150;
const SAVE_DELAY = 350;

let boot: Boot;
let settings: Settings;
let status: ShieldStatus = { want: true, active: false, support: "none" };
let notes = new Map<string, Summary>();
let categories: Category[] = [];
let view: View = { kind: "all" };
let query = "";
let hits: Set<string> | null = null;
let current: string | null = null;
let shown = PAGE_SIZE;
/** Ana pencerede: açık sayfanın içeriği panelde mi? */
let paneActive = false;
/** Açık sayfa kilitli ve kasası kapalı: içerik yerine parola sorulur. */
let sealed = false;

const $app = document.getElementById("app")!;
const note = () => (current ? notes.get(current) : undefined);
/** Alt sayfanın bağlı olduğu sayfa; değilse kendisi. */
const rootOf = (n: Summary) => (n.parent && notes.get(n.parent)) || n;
const childrenOf = (id: string) =>
  [...notes.values()].filter((n) => n.parent === id && n.trashed === null).sort((a, b) => a.position - b.position || a.created - b.created);
const isAlive = (n: Summary) => n.trashed === null && rootOf(n).trashed === null;
const heading = (n: Summary) =>
  n.title.trim() || (n.hidden ? t("Adsız gizli sayfa") : n.snippet.slice(0, 60)) || (n.parent ? t("Adsız alt sayfa") : t("Adsız sayfa"));
const fullHeading = (n: Summary) => (n.parent ? `${heading(rootOf(n))} › ${heading(n)}` : heading(n));
const rect = (e: Event) => (e.currentTarget as Element).getBoundingClientRect();

// ---- Tarihler ----

const dayStart = (offset = 0) => {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - offset).getTime();
};
const fmtTime = new Intl.DateTimeFormat(lang === "tr" ? "tr" : "en-GB", { hour: "2-digit", minute: "2-digit" });
const fmtDay = new Intl.DateTimeFormat(lang === "tr" ? "tr" : "en-GB", { day: "numeric", month: "short" });
const fmtFull = new Intl.DateTimeFormat(lang === "tr" ? "tr" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
const shortDate = (t: number) =>
  t >= dayStart() ? fmtTime.format(t) : new Date(t).getFullYear() === new Date().getFullYear() ? fmtDay.format(t) : fmtFull.format(t);
const group = (n: Summary) =>
  n.pinned ? t("Sabitlenenler")
  : n.updated >= dayStart() ? t("Bugün")
  : n.updated >= dayStart(1) ? t("Dün")
  : n.updated >= dayStart(7) ? t("Son 7 gün")
  : t("Daha eski");

// ---- İskelet ----

const shutter = h(
  "button",
  { type: "button", class: "shutter", role: "switch", onclick: () => toggleShield() },
  h("span", { class: "shutter-track", "aria-hidden": "true" }, h("span", { class: "lens" }), h("span", { class: "cover" })),
  h("span", { class: "shutter-text" }, h("strong"), h("span")),
);
const nav = h("nav", { "aria-label": t("Sayfa grupları") });
const updateButton = h("button", { type: "button", class: "nav-item update", hidden: true, onclick: () => openUpdate() }, icon(CircleArrowUp), h("span", { class: "grow" }));
const rail = h(
  "aside",
  { class: "rail" },
  shutter,
  nav,
  updateButton,
  h("div", { class: "rail-end" },
    h("button", { type: "button", class: "nav-item", onclick: () => openSettings() }, icon(Cog), h("span", { class: "grow" }, t("Ayarlar"))),
    h("button", { type: "button", class: "icon-btn", "aria-label": t("Dil"), "data-tip": t("Dil"), onclick: (e: Event) => languageMenu(rect(e)) }, flag(lang))),
);

const searchInput = h("input", {
  type: "text",
  placeholder: t("Sayfalarda ara"),
  "aria-label": t("Sayfalarda ara"),
  autocomplete: "off",
  spellcheck: "false",
  oninput: () => runSearch(),
  onkeydown: (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      searchInput.value = "";
      runSearch();
      sheet.focusAt();
    } else if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      list.querySelector<HTMLElement>(".row")?.focus();
    }
  },
});
const list = h("div", { class: "list", role: "listbox", "aria-label": t("Sayfalar"), onscroll: () => growList() });
const listHead = h("div", { class: "list-head" });
const listPane = h(
  "section",
  { class: "pane-list", "aria-label": t("Sayfa listesi") },
  h("div", { class: "search" }, icon(Search, 16), searchInput, iconButton(Plus, t("Yeni sayfa (Ctrl+N)"), () => newNote())),
  listHead,
  list,
);

const toolbar = h("div", { class: "toolbar", role: "toolbar", "aria-label": t("Biçimlendirme") });
const titleInput = h("input", {
  class: "title",
  type: "text",
  placeholder: t("Başlık"),
  "aria-label": t("Sayfa başlığı"),
  autocomplete: "off",
  spellcheck: "false",
  oninput: () => changed(),
  onkeydown: (e: KeyboardEvent) => {
    if ((e.key === "Enter" && !e.isComposing) || e.key === "ArrowDown") {
      e.preventDefault();
      sheet.focusAt("start");
    }
  },
});
const meta = h("div", { class: "meta" });
const banner = h("div", { class: "banner", hidden: true });
const body = h("div", { class: "body" });
const linkBar = h("div", { class: "context-bar", hidden: true });
const pageActions = h("div", { class: "page-actions" });
const corner = h("div", { class: "corner", "aria-hidden": "true" });
const tabs = h("div", { class: "tabs", role: "tablist", "aria-label": t("Alt sayfalar"), hidden: true });
const paper = h("div", { class: "paper" }, titleInput, meta, body);
const scroller = h("div", { class: "scroller", onscroll: () => toTop.classList.toggle("on", scroller.scrollTop > 500) }, paper);
const toTop = iconButton(ArrowUp, t("Yukarı çık"), () => scroller.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), { class: "icon-btn to-top" });
const emptyState = h("div", { class: "empty", hidden: true });
const sheetPane = h(
  "main",
  { class: "sheet" },
  h("div", { class: "sheet-bar" },
    iconButton(PanelLeft, t("Listeyi aç veya kapat (Ctrl+\\)"), () => toggleList(), { class: "icon-btn list-toggle" }),
    toolbar, pageActions),
  banner, tabs, scroller, toTop, linkBar, emptyState, corner,
);
const curtain = h(
  "div",
  { class: "curtain", hidden: true },
  h("p", {}, t("Notların örtülü")),
  h("p", {}, t("Görmek için pencereye tıkla.")),
);

$app.append(rail, listPane, sheetPane, curtain);

const sheet = createEditor(body, {
  blocks: () => blocks,
  onChange: () => changed(),
  onState: () => scheduleToolbar(),
  onLink: (href) => followLink(href),
  onImport: (file) => importFile(file),
});
const ed = sheet.editor;

// ---- Kaydetme ----

let dirty = false;
let timer = 0;
let saving: Promise<void> = Promise.resolve();

function changed() {
  if (!current || sealed) return;
  dirty = true;
  clearTimeout(timer);
  timer = window.setTimeout(flush, SAVE_DELAY);
}

/** Bekleyen değişikliği yazar. Sayfa değişmeden ve pencere kapanmadan önce beklenir. */
function flush(): Promise<void> {
  clearTimeout(timer);
  if (dirty && current) {
    dirty = false;
    const [id, title, doc] = [current, titleInput.value, ed.getJSON()];
    saving = saving.then(async () => {
      try {
        put(await api.save(id, title, doc));
        tellOther();
        renderList();
        if (id === current) renderMeta();
      } catch (e) {
        if (id === current) dirty = true;
        fail(t("Kaydedilemedi: {0}", String(e)));
      }
    });
  }
  return saving;
}

/** İki pencere aynı depoyu gösterir; biri değiştirince diğeri listesini tazeler. */
const tellOther = () => {
  if (IS_PANE) void emitTo("main", "notes-changed");
  else if (paneActive) void emitTo("pane", "notes-changed");
};

/** Panelde istenen, ama ana pencereye ait olan işler. */
async function askMain(cmd: string, id: string | null = null) {
  await flush();
  await api.focusMain();
  await emitTo("main", "pane-command", { cmd, id });
}

const sheetRect = () => {
  const r = sheetPane.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};

/** Pencere yayındaysa gizlenen sayfanın içeriği hiçbir ayara bakılmadan panelde açılır. */
const usesPane = (n?: Summary) => !IS_PANE && boot.paneWorks && !settings.shield && !!n?.hidden;

const put = (n: Summary) => void notes.set(n.id, n);

async function reload() {
  notes = new Map((await api.list()).map((n) => [n.id, n]));
}

// ---- Sayfa açma ----

const painted = () =>
  new Promise<void>((r) => {
    // Pencere gizliyken kare çizilmez; zamanlayıcı sonsuza dek beklemeyi önler.
    const t = setTimeout(r, 120);
    requestAnimationFrame(() => requestAnimationFrame(() => (clearTimeout(t), r())));
  });

let openSeq = 0;

async function openNote(id: string, focus: "title" | "body" | null = null): Promise<void> {
  if (IS_PANE && id !== current) return askMain("open", id);
  const seq = ++openSeq;
  await flush();
  if (!notes.has(id)) await reload();
  // Paneldeki son yazılan kaydedilmeden aynı sayfa burada eski hâliyle açılmasın.
  if (paneActive) await flushPane();
  if (seq !== openSeq) return;
  try {
    if (usesPane(notes.get(id))) {
      // İçerik bu pencereye hiç girmez; yerini tutan yazı çizildikten sonra panel üstüne gelir.
      current = id;
      paneActive = true;
      sealed = false;
      titleInput.value = "";
      sheet.load({ type: "doc", content: [{ type: "paragraph" }] }, false);
      $app.classList.remove("list-open");
      render();
      await painted();
      if (seq !== openSeq) return;
      await settle();
      return await api.paneOpen(id, sheetRect());
    }
    // Gizli sayfaysa Rust tarafı önce pencereyi yayından çıkarır, içeriği sonra verir.
    const n = await api.open(id);
    if (seq !== openSeq) return;
    const { doc, ...summary } = n;
    put(summary);
    current = id;
    await leavePane();
    sealed = doc === null;
    dirty = false;
    titleInput.value = n.title;
    titleInput.readOnly = n.trashed !== null;
    sheet.load(doc ?? { type: "doc", content: [{ type: "paragraph" }] }, !!doc && n.trashed === null);
    scroller.scrollTop = 0;
    render();
    list.querySelector(".row[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
    if (sealed) emptyState.querySelector("input")?.focus();
    else if (focus === "title") titleInput.focus();
    else if (focus === "body") sheet.focusAt("end");
    $app.classList.remove("list-open");
    await painted();
    if (seq === openSeq) await settle();
  } catch (e) {
    fail(e);
  }
}

async function leavePane() {
  if (!paneActive) return;
  paneActive = false;
  await api.paneClose();
}

async function closeNote() {
  openSeq++;
  if (paneActive) await flushPane();
  await leavePane();
  current = null;
  sealed = false;
  dirty = false;
  titleInput.value = "";
  sheet.load({ type: "doc", content: [{ type: "paragraph" }] }, false);
  render();
  await painted();
  await settle();
}

async function settle() {
  if (IS_PANE) return;
  const next = await api.settleShield(current);
  // Panel açıkken gerçek durumu panel bildirir ("pane-status").
  if (!paneActive) status = next;
  renderShutter();
}

async function newNote() {
  if (IS_PANE) return askMain("new");
  try {
    if (view.kind === "trash" || view.kind === "hidden" || view.kind === "starred") view = { kind: "all" };
    clearSearch();
    const n = await api.create(view.kind === "category" ? view.id : null);
    put(n);
    await openNote(n.id, "title");
  } catch (e) {
    fail(e);
  }
}

async function newChild() {
  const n = note();
  if (!n || n.trashed !== null) return;
  try {
    if (n.locked && !(await vault.ensure())) return;
    const child = await api.create(null, n.id);
    put(child);
    tellOther();
    await openNote(child.id, "title");
  } catch (e) {
    fail(e);
  }
}

async function changeChild(run: () => Promise<unknown>) {
  try {
    await flush();
    await run();
    await reload();
    tellOther();
    render();
  } catch (e) {
    fail(e);
  }
}

/** Aynı sayfanın alt sayfaları arasında gezer. */
function stepChild(delta: number) {
  const n = note();
  if (!n) return;
  const root = rootOf(n);
  const all = [root, ...childrenOf(root.id)];
  if (all.length > 1) void openNote(all[(all.findIndex((x) => x.id === n.id) + delta + all.length) % all.length].id);
}

// ---- Kilit ----

const vault = vaultFlows(() => (IS_PANE ? api.settleShield(current).then(() => {}) : settle()));

async function lockNow() {
  await flush();
  if (paneActive) await flushPane();
  if (!dirty) await api.vaultLock();
}

async function toggleLock(n: Summary) {
  try {
    await flush();
    if (paneActive) await flushPane();
    if (!(await vault.ensure())) return;
    await api.patch(n.id, { field: "locked", value: !n.locked });
    // "Kilitle" denince sayfa hemen kapanır. Kasa ortak olduğu için açık duran diğer kilitli sayfalar da kapanır.
    if (!n.locked) await api.vaultLock();
    await reload();
    tellOther();
    if (current && rootOf(note()!).id === n.id && !paneActive) await openNote(current);
    else render();
    toast(n.locked ? t("Kilit kaldırıldı") : t("Sayfa kilitlendi"));
  } catch (e) {
    fail(e);
  }
}

/** Kasa açılınca ya da kapanınca açık olan kilitli sayfayı yeniden yükler. */
async function vaultChanged() {
  // Diğer pencerede yeni kilitlenen sayfa burada henüz kilitsiz görünüyor olabilir.
  await reload().catch(fail);
  if (current && !paneActive && note()?.locked) void openNote(current, sealed ? "body" : null);
}

let touched = 0;
/** Kilit süresi, uygulama kullanıldıkça baştan başlar. */
function touch() {
  if (Date.now() - touched < 10_000) return;
  touched = Date.now();
  void api.touch();
}
for (const e of ["pointermove", "pointerdown", "keydown", "wheel"]) addEventListener(e, touch, { capture: true, passive: true });

// ---- Yayında gizleme ----

async function toggleShield() {
  if (IS_PANE) return askMain("shield");
  await updateSettings({ shield: !settings.shield });
}

async function togglePageHidden(n: Summary) {
  await patch(n.id, { field: "hidden", value: !n.hidden });
  const open = note();
  if (open && rootOf(open).id === rootOf(n).id) {
    await reload();
    await reopen();
  }
}

/** Gizlilik değişince açık sayfayı doğru pencereye taşır. Panelde bunu ana pencere yapar. */
async function reopen() {
  if (IS_PANE || !current) return settle();
  if (usesPane(note()) !== paneActive) await openNote(current);
  else await settle();
}

function shieldText(): [string, string] {
  if (paneActive) return status.active ? [t("Sayfa gizli"), t("Pencere görünüyor")] : [t("Sayfa açılamadı"), t("Gizleme uygulanamadı")];
  if (!status.want) return [t("Yayında görünüyor"), t("Gizleme kapalı")];
  const what = settings.shield ? t("Tüm uygulama") : t("Bu sayfa");
  if (status.want && !status.active) {
    return status.support === "none" ? [t("Yayında görünüyor"), t("Sistem desteklemiyor")] : [t("Yayında görünüyor"), t("Gizleme uygulanamadı")];
  }
  if (status.support === "partial") return [t("Kısmen gizli"), t("Bazı programlar görür")];
  if (status.support === "black") return [t("İçerik gizli"), t("Pencere siyah görünür")];
  return [t("Yayında gizli"), what];
}

function renderShutter() {
  const [a, b] = shieldText();
  // Yalnızca sayfa içeriği gizliyken pencere yayındadır; kapak açık kalır, ışık turuncuya döner.
  const closed = !paneActive && status.want && status.active;
  shutter.querySelector("strong")!.textContent = a;
  shutter.querySelector(".shutter-text > span")!.textContent = b;
  shutter.setAttribute("aria-checked", String(closed));
  shutter.setAttribute("aria-label", `${a}. ${b}`);
  shutter.classList.toggle("partial", paneActive ? status.active : closed && status.support === "partial");
}

let curtainTimer = 0;
/** Odak ana pencereyle panel arasında gezerken örtü inmesin diye kısa süre beklenir. */
const updateCurtain = () => {
  clearTimeout(curtainTimer);
  curtainTimer = window.setTimeout(async () => {
    curtain.hidden = !settings.curtain || (await api.focused());
  }, 60);
};

// ---- Listeyi çizme ----

/** Alt sayfalar listede ayrı satır olmaz; yalnızca aramada ve çöpte kendi başlarına görünür. */
function visibleNotes(): Summary[] {
  const edited = new Map<string, number>();
  for (const n of notes.values()) if (n.parent) edited.set(n.parent, Math.max(edited.get(n.parent) ?? 0, n.updated));
  const updated = (n: Summary) => Math.max(n.updated, edited.get(n.id) ?? 0);
  const all = [...notes.values()].filter((n) => {
    if (hits) return hits.has(n.id) && (view.kind === "trash" ? n.trashed !== null : isAlive(n));
    if (view.kind === "trash") return n.trashed !== null;
    if (n.trashed !== null || n.parent) return false;
    if (view.kind === "starred") return n.starred;
    if (view.kind === "hidden") return n.hidden;
    if (view.kind === "category") return n.category === view.id;
    return true;
  });
  if (view.kind === "trash") return all.sort((a, b) => b.trashed! - a.trashed!);
  return all.sort((a, b) => Number(b.pinned) - Number(a.pinned) || updated(b) - updated(a));
}

function row(n: Summary, active: string | undefined) {
  const root = rootOf(n);
  const cat = categories.find((c) => c.id === root.category);
  const count = n.parent ? 0 : childrenOf(n.id).length;
  const el = h(
    "div",
    {
      class: "row",
      role: "option",
      tabindex: n.id === active ? 0 : -1,
      "aria-selected": String(n.id === active),
      "data-id": n.id,
      onclick: () => openNote(n.id),
      oncontextmenu: (e: MouseEvent) => {
        e.preventDefault();
        noteMenu(new DOMRect(e.clientX, e.clientY, 0, 0), n);
      },
      onkeydown: (e: KeyboardEvent) => {
        const sib = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        const rows = [...list.querySelectorAll<HTMLElement>(".row")];
        if (sib && !e.altKey) {
          e.preventDefault();
          rows[rows.indexOf(el) + sib]?.focus();
        } else if (e.key === "Enter") {
          e.preventDefault();
          void openNote(n.id, "body");
        } else if (e.key === "Delete" && n.trashed === null) void trash(n);
      },
    },
    h("div", { class: "row-title" }, h("span", { class: "grow" }, fullHeading(n)),
      n.starred && icon(Star, 13), n.locked && icon(LockKeyhole, 13), n.hidden && icon(EyeOff, 13)),
    h("div", { class: "row-text" }, n.hidden ? t("İçeriği listede gösterilmez") : n.locked ? t("Kilitli") : n.quiet ? t("Kısa açıklama gizli") : n.snippet || t("Boş sayfa")),
    h("div", { class: "row-meta" }, h("span", {}, shortDate(n.updated)),
      count > 0 && h("span", {}, count === 1 ? t("1 alt sayfa") : t("{0} alt sayfa", count)),
      cat && h("span", { class: "row-cat" }, dot(cat.color), h("span", { class: "ellipsis" }, cat.name))),
  );
  if (n.color) el.append(setColor(h("span", { class: "dogear" }), n.color));
  return el;
}

function viewName() {
  if (hits) return t("Arama sonuçları");
  if (view.kind === "category") {
    const id = view.id;
    return categories.find((c) => c.id === id)?.name ?? "";
  }
  return { all: t("Tüm sayfalar"), starred: t("Yıldızlılar"), hidden: t("Gizli sayfalar"), trash: t("Çöp") }[view.kind];
}

function renderList() {
  if (IS_PANE) return;
  const items = visibleNotes();
  const top = list.scrollTop;
  const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>(".row")?.dataset.id;
  const open = note();
  const active = open && (hits || view.kind === "trash" ? open.id : rootOf(open).id);
  const frag = document.createDocumentFragment();
  let last = "";
  for (const n of items.slice(0, shown)) {
    const g = view.kind === "trash" || hits ? "" : group(n);
    if (g !== last) frag.append(h("h3", { role: "presentation" }, (last = g)));
    frag.append(row(n, active));
  }
  if (!items.length) {
    const text = hits ? t("Eşleşen sayfa yok. Daha kısa bir kelime dene.")
      : view.kind === "trash" ? t("Çöp boş.")
      : view.kind === "starred" ? t("Sık açtığın sayfaları yıldızla, burada dursun.")
      : view.kind === "hidden" ? t("Bir sayfayı gizli yapmak için sayfa menüsünden “Yayında gizle”yi seç.")
      : t("Burada sayfa yok. Ctrl+N ile yeni bir sayfa aç.");
    frag.append(h("p", { class: "list-empty" }, text));
  }
  list.replaceChildren(frag);
  list.scrollTop = top;
  if (focused) list.querySelector<HTMLElement>(`.row[data-id="${focused}"]`)?.focus();
  listHead.replaceChildren(
    h("h2", { class: "grow" }, viewName()),
    h("span", { class: "count" }, String(items.length)),
  );
  if (view.kind === "trash" && !hits && items.length) {
    listHead.append(h("button", { type: "button", class: "btn small", onclick: () => emptyTrash() }, t("Çöpü boşalt")));
  }
}

function growList() {
  if (list.scrollTop + list.clientHeight > list.scrollHeight - 400 && shown < visibleNotes().length) {
    shown += PAGE_SIZE;
    renderList();
  }
}

function renderNav() {
  if (IS_PANE) return;
  const alive = [...notes.values()].filter((n) => n.trashed === null && !n.parent);
  const trashed = [...notes.values()].filter((n) => n.trashed !== null).length;
  const item = (label: string, ic: IconNode | null, v: View, count: number, color?: Color | null) => {
    const on = !hits && view.kind === v.kind && (v.kind !== "category" || (view.kind === "category" && view.id === v.id));
    return h(
      "button",
      { type: "button", class: "nav-item", "aria-current": on ? "true" : null, "data-drop": v.kind === "category" ? v.id : v.kind, onclick: () => go(v),
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          const c = v.kind === "category" && categories.find((c) => c.id === v.id);
          if (c) categoryMenu(new DOMRect(e.clientX, e.clientY, 0, 0), c);
        } },
      ic ? icon(ic) : h("span", { class: "dot-slot" }, dot(color ?? null)),
      h("span", { class: "grow" }, label),
      count > 0 && h("span", { class: "count" }, String(count)),
    );
  };
  nav.replaceChildren(
    item(t("Tüm sayfalar"), Files, { kind: "all" }, alive.length),
    item(t("Yıldızlılar"), Star, { kind: "starred" }, alive.filter((n) => n.starred).length),
    item(t("Gizli sayfalar"), EyeOff, { kind: "hidden" }, alive.filter((n) => n.hidden).length),
    item(t("Çöp"), Trash2, { kind: "trash" }, trashed),
    h("div", { class: "nav-head" }, h("h2", { class: "grow" }, t("Kategoriler")),
      iconButton(Plus, t("Yeni kategori"), (e) => categoryForm(rect(e)))),
    ...categories.map((c) => item(c.name, null, { kind: "category", id: c.id }, alive.filter((n) => n.category === c.id).length, c.color)),
  );
  if (!categories.length) nav.append(h("p", { class: "nav-empty" }, t("Oyun, iş, alışveriş gibi konular ekle.")));
}

// ---- Sayfayı sol sütuna sürükleme ----

/** Bırakılan yerin ne yapacağı; değişecek bir şey yoksa `null`. */
function dropAction(n: Summary, target: string): (() => Promise<void>) | null {
  // Kategori ve yıldız ana sayfaya aittir.
  const root = rootOf(n);
  const cat = categories.find((c) => c.id === target);
  if (cat) {
    const old = root.category;
    return old === cat.id ? null : async () => {
      await patch(root.id, { field: "category", value: cat.id });
      toast(t("“{0}” kategorisine taşındı", cat.name), { label: t("Geri al"), run: () => void patch(root.id, { field: "category", value: old }) });
    };
  }
  if (target === "starred" && !root.starred) {
    return async () => {
      await patch(root.id, { field: "starred", value: true });
      toast(t("Yıldızlandı"), { label: t("Geri al"), run: () => void patch(root.id, { field: "starred", value: false }) });
    };
  }
  if (target === "hidden" && !n.hidden) return () => togglePageHidden(n);
  if (target === "trash") return () => trash(n);
  return null;
}

/**
 * Tarayıcının kendi sürüklemesi kullanılmaz: onun önizlemesi, gizlenen pencerenin dışında ayrı bir
 * pencere olarak çizilir ve yayında görünür. Buradaki etiket pencerenin içindedir, yalnızca listede
 * zaten yazan başlığı taşır.
 */
list.addEventListener("pointerdown", (down) => {
  const id = (down.target as Element).closest<HTMLElement>(".row")?.dataset.id;
  const n = id && notes.get(id);
  if (!n || down.button !== 0 || down.pointerType === "touch" || n.trashed !== null) return;
  const stop = new AbortController();
  const on = { signal: stop.signal };
  const ghost = h("div", { class: "drag-ghost", "aria-hidden": "true" }, heading(n));
  let dragging = false;
  let [x, y] = [down.clientX, down.clientY];

  const target = () => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]");
    const run = el ? dropAction(n, el.dataset.drop!) : null;
    return el && run ? { el, run } : null;
  };
  const mark = () => {
    const el = target()?.el;
    for (const old of nav.querySelectorAll(".drop")) if (old !== el) old.classList.remove("drop");
    el?.classList.add("drop");
  };
  const frame = () => {
    if (!dragging) return;
    // Kategoriler sığmıyorsa kenara yaklaşınca sütun kayar.
    const r = nav.getBoundingClientRect();
    if (x > r.left && x < r.right) nav.scrollTop += y < r.top + 28 ? -6 : y > r.bottom - 28 ? 6 : 0;
    mark();
    requestAnimationFrame(frame);
  };
  const end = () => {
    stop.abort();
    dragging = false;
    ghost.remove();
    nav.querySelector(".drop")?.classList.remove("drop");
    document.body.classList.remove("dragging");
  };

  addEventListener("pointermove", (e) => {
    [x, y] = [e.clientX, e.clientY];
    if (!dragging) {
      if (Math.hypot(x - down.clientX, y - down.clientY) < 6) return;
      dragging = true;
      list.setPointerCapture(down.pointerId);
      document.body.append(ghost);
      document.body.classList.add("dragging");
      requestAnimationFrame(frame);
    }
    ghost.style.transform = `translate(${x + 12}px, ${y + 10}px)`;
  }, on);
  addEventListener("pointerup", (e) => {
    [x, y] = [e.clientX, e.clientY];
    const run = dragging ? target()?.run : null;
    if (dragging) {
      // Bırakınca gelen tıklama sayfayı açmasın.
      const eat = (c: Event) => c.stopPropagation();
      addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", eat, { capture: true }));
    }
    end();
    if (run) void run();
  }, on);
  addEventListener("pointercancel", end, on);
  addEventListener("blur", end, on);
  addEventListener("keydown", (e) => {
    if (!dragging || e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    end();
  }, { ...on, capture: true });
});

function go(v: View) {
  view = v;
  shown = PAGE_SIZE;
  clearSearch();
  render();
  list.scrollTop = 0;
  $app.classList.add("list-open");
}

let searchSeq = 0;
async function runSearch() {
  query = searchInput.value.trim();
  const seq = ++searchSeq;
  await flush();
  const found = query ? new Set(await api.search(query)) : null;
  if (seq !== searchSeq) return;
  hits = found;
  shown = PAGE_SIZE;
  renderList();
  renderNav();
}

function clearSearch() {
  searchSeq++;
  searchInput.value = query = "";
  hits = null;
}

// ---- Açık sayfayı çizme ----

function renderMeta() {
  const n = note();
  if (!n || paneActive || sealed) return;
  const root = rootOf(n);
  const cat = categories.find((c) => c.id === root.category);
  const kids = n.trashed === null ? childrenOf(root.id) : [];
  meta.replaceChildren(
    h("button", { type: "button", class: "chip", onclick: (e: Event) => pickCategory(rect(e), root), disabled: n.trashed !== null },
      cat ? dot(cat.color) : icon(Folder, 14), cat?.name ?? t("Kategori seç")),
    n.trashed === null && !kids.length ? h("button", { type: "button", class: "chip", onclick: () => newChild() }, icon(FilePlus2, 14), t("Alt sayfa ekle")) : "",
    h("span", {}, t("{0} tarihinde açıldı", fmtFull.format(n.created))),
    h("span", {}, t("Son düzenleme {0}", shortDate(n.updated))),
  );
  setColor(corner, root.color);
  renderTabs(root, kids);
  const hiddenLabel = n.hidden ? t("Bu sayfayı yayında göster") : t("Bu sayfayı yayında gizle");
  const live = n.trashed === null;
  pageActions.replaceChildren(
    ...(n.locked ? [iconButton(LockKeyhole, t("Şimdi kilitle (Ctrl+L)"), () => void lockNow())] : []),
    ...(live
      ? [
          iconButton(EyeOff, hiddenLabel, () => togglePageHidden(note()!), { "aria-pressed": String(n.hidden) }),
          iconButton(Star, root.starred ? t("Yıldızı kaldır") : t("Yıldızla"), () => patch(root.id, { field: "starred", value: !root.starred }), { "aria-pressed": String(root.starred) }),
          iconButton(Pin, root.pinned ? t("Sabitlemeyi kaldır") : t("Başa sabitle"), () => patch(root.id, { field: "pinned", value: !root.pinned }), { "aria-pressed": String(root.pinned) }),
        ]
      : []),
    iconButton(EllipsisVertical, t("Sayfa menüsü"), (e) => noteMenu(rect(e), note()!)),
  );
  banner.hidden = live;
  if (!live) {
    banner.replaceChildren(
      h("span", { class: "grow" }, settings.trashDays
        ? t("Bu sayfa çöpte. {0} tarihinden sonra silinir.", fmtDay.format(n.trashed! + settings.trashDays * 86_400_000))
        : t("Bu sayfa çöpte.")),
      h("button", { type: "button", class: "btn small", onclick: () => restore(n) }, t("Geri al")),
      h("button", { type: "button", class: "btn small danger", onclick: () => deleteForever(n) }, t("Kalıcı sil")),
    );
  }
}

function renderTabs(root: Summary, kids: Summary[]) {
  tabs.hidden = !kids.length;
  const left = tabs.scrollLeft;
  tabs.replaceChildren(
    ...[root, ...kids].map((x) =>
      h("button", { type: "button", role: "tab", "aria-selected": String(x.id === current),
        onclick: () => x.id !== current && openNote(x.id),
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          noteMenu(new DOMRect(e.clientX, e.clientY, 0, 0), x);
        } }, heading(x))),
    iconButton(Plus, t("Alt sayfa ekle (Ctrl+T)"), () => newChild()),
  );
  tabs.scrollLeft = left;
  tabs.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function render() {
  const n = note();
  $app.classList.toggle("pane-active", paneActive);
  scroller.hidden = toolbar.hidden = pageActions.hidden = !n || paneActive || sealed;
  emptyState.hidden = !scroller.hidden;
  if (scroller.hidden) {
    tabs.hidden = true;
    toTop.classList.remove("on");
    setColor(corner, null);
  }
  if (!sealed) delete emptyState.dataset.lock;
  if (n && sealed) {
    banner.hidden = true;
    // Yazılmakta olan parola, liste tazelenince silinmesin.
    if (emptyState.dataset.lock !== n.id) {
      emptyState.dataset.lock = n.id;
      emptyState.replaceChildren(icon(LockKeyhole, 28), vault.form(fullHeading(n), () => {}));
    }
  } else if (paneActive) {
    banner.hidden = true;
    emptyState.replaceChildren(icon(EyeOff, 28), h("p", {}, t("Bu sayfa yayında gizli.")));
  } else if (!n) {
    banner.hidden = true;
    emptyState.replaceChildren(
      h("p", {}, t("Açık sayfa yok.")),
      h("button", { type: "button", class: "btn", onclick: () => newNote() }, t("Yeni sayfa")),
    );
  }
  renderNav();
  renderList();
  renderMeta();
  renderToolbar();
}

// ---- Sayfa işlemleri ----

async function patch(id: string, p: Patch) {
  try {
    if (id === current) await flush();
    put(await api.patch(id, p));
    tellOther();
    render();
  } catch (e) {
    fail(e);
  }
}

async function trash(n: Summary): Promise<void> {
  if (IS_PANE) return askMain("trash", n.id);
  const order = visibleNotes();
  const at = order.findIndex((x) => x.id === n.id);
  const next = n.parent ? rootOf(n) : (order[at + 1] ?? order[at - 1]);
  const open = note();
  const wasOpen = open && (open.id === n.id || open.parent === n.id);
  await patch(n.id, { field: "trashed", value: true });
  if (wasOpen) await (next ? openNote(next.id) : closeNote());
  toast(t("Çöpe taşındı"), { label: t("Geri al"), run: () => void restore(n) });
}

async function restore(n: Summary): Promise<void> {
  if (IS_PANE) return askMain("restore", n.id);
  await patch(n.id, { field: "trashed", value: false });
  await reload();
  if (view.kind === "trash") view = { kind: "all" };
  await openNote(n.id);
}

async function deleteForever(n: Summary): Promise<void> {
  if (IS_PANE) return askMain("delete", n.id);
  if (!(await confirmBox("Bu sayfa kalıcı silinsin mi?", t(n.parent ? "“{0}” geri getirilemez." : "“{0}”, varsa alt sayfalarıyla birlikte, geri getirilemez.", fullHeading(n)), "Kalıcı sil"))) return;
  await purge(n.id);
}

async function emptyTrash() {
  const count = [...notes.values()].filter((n) => n.trashed !== null).length;
  if (await confirmBox(t("Çöp boşaltılsın mı?"), t("{0} sayfa kalıcı silinir ve geri getirilemez.", count), t("Çöpü boşalt"))) await purge(null);
}

async function purge(id: string | null) {
  try {
    await api.purge(id);
    await reload();
    if (current && !notes.has(current)) await closeNote();
    else render();
  } catch (e) {
    fail(e);
  }
}

function noteMenu(at: DOMRect, n: Summary) {
  if (n.trashed !== null) {
    menu(at, [
      { label: t("Geri al"), icon: RotateCcw, run: () => restore(n) },
      { label: t("Kalıcı sil"), icon: Trash2, danger: true, run: () => deleteForever(n) },
    ]);
    return;
  }
  if (n.parent) {
    menu(at, [
      { label: t("Sola taşı"), icon: ArrowLeft, run: () => changeChild(() => api.moveChild(n.id, false)) },
      { label: t("Sağa taşı"), icon: ArrowRight, run: () => changeChild(() => api.moveChild(n.id, true)) },
      { label: t("Ayrı sayfa yap"), icon: SquareArrowOutUpRight, run: () => changeChild(() => api.detachChild(n.id)) },
      { label: t("Paylaş"), icon: Share2, run: () => share(n) },
      null,
      { label: t("Alt sayfayı çöpe taşı"), icon: Trash2, danger: true, run: () => trash(n) },
    ]);
    return;
  }
  menu(at, [
    { label: n.hidden ? t("Yayında göster") : t("Yayında gizle"), icon: EyeOff, run: () => togglePageHidden(n) },
    { label: n.locked ? t("Kilidi kaldır") : t("Parolayla kilitle"), icon: n.locked ? LockKeyholeOpen : LockKeyhole, run: () => void toggleLock(n) },
    { label: n.quiet ? t("Kısa açıklamayı göster") : t("Kısa açıklamayı gizle"), icon: MessageSquareOff, run: () => patch(n.id, { field: "quiet", value: !n.quiet }) },
    { label: n.starred ? t("Yıldızı kaldır") : t("Yıldızla"), icon: Star, run: () => patch(n.id, { field: "starred", value: !n.starred }) },
    { label: n.pinned ? t("Sabitlemeyi kaldır") : t("Başa sabitle"), icon: Pin, run: () => patch(n.id, { field: "pinned", value: !n.pinned }) },
    null,
    { label: t("Sayfa rengi"), icon: Baseline, run: () => pickColor(at, n.color, (c) => patch(n.id, { field: "color", value: c })) },
    { label: t("Kategori"), icon: Tag, run: () => pickCategory(at, n) },
    null,
    { label: t("Paylaş"), icon: Share2, run: () => share(n) },
    { label: t("Çöpe taşı"), icon: Trash2, danger: true, run: () => trash(n) },
  ]);
}

function pickCategory(at: DOMRect, n: Summary) {
  menu(at, [
    ...categories.map((c) => ({
      label: c.name, swatch: c.color, checked: c.id === n.category,
      run: () => patch(n.id, { field: "category", value: c.id }),
    })),
    ...(n.category ? [{ label: t("Kategoriden çıkar"), icon: X, run: () => patch(n.id, { field: "category", value: null }) }] : []),
    ...(categories.length ? [null] : []),
    { label: t("Yeni kategori"), icon: Plus, run: () => categoryForm(at, undefined, (c) => patch(n.id, { field: "category", value: c.id })) },
  ]);
}

function categoryMenu(at: DOMRect, c: Category) {
  menu(at, [
    { label: t("Adını ve rengini değiştir"), icon: Tag, run: () => categoryForm(at, c) },
    { label: t("Kategoriyi sil"), icon: Trash2, danger: true, run: async () => {
      if (!(await confirmBox(t("“{0}” kategorisi silinsin mi?", c.name), t("İçindeki sayfalar silinmez, kategorisiz kalır."), t("Kategoriyi sil")))) return;
      try {
        await api.deleteCategory(c.id);
        categories = categories.filter((x) => x.id !== c.id);
        if (view.kind === "category" && view.id === c.id) view = { kind: "all" };
        await reload();
        tellOther();
        render();
      } catch (e) {
        fail(e);
      }
    } },
  ]);
}

function categoryForm(at: DOMRect, c?: Category, done?: (c: Category) => void) {
  let color: Color | null = c?.color ?? null;
  const name = h("input", { type: "text", class: "field", placeholder: t("Kategori adı"), "aria-label": t("Kategori adı"), autocomplete: "off", maxlength: 40 });
  name.value = c?.name ?? "";
  const swatches = colorField(color, (x) => (color = x), true);
  popover(at, h("form", {
    class: "form",
    onsubmit: async (e: Event) => {
      e.preventDefault();
      try {
        const saved = await api.saveCategory(c?.id ?? null, name.value, color);
        categories = c ? categories.map((x) => (x.id === saved.id ? saved : x)) : [...categories, saved];
        tellOther();
        closePopover();
        render();
        done?.(saved);
      } catch (err) {
        fail(err);
      }
    },
  }, name, swatches, h("button", { type: "submit", class: "btn primary" }, c ? t("Kaydet") : t("Kategori ekle"))));
  name.focus();
}

// ---- Paylaşma ----

async function share(n: Summary) {
  if (n.locked && !usesPane(n) && !(await vault.ensure())) return;
  if (n.id !== current) await openNote(n.id);
  // Gizli sayfanın içeriği panelde; paylaşma kutusu da orada açılır.
  if (paneActive) return void emitTo("pane", "pane-share", n.id);
  await flush();
  const hasSecret = JSON.stringify(ed.getJSON()).includes('"type":"secret"');
  const dlg = dialog(
    h("div", { class: "ask" },
      h("h2", {}, t("Sayfayı paylaş")),
      h("p", {}, childrenOf(n.id).length
        ? t("Dosyayı alan kişi Robz Notes'ta açınca sayfa, alt sayfaları ve resimleriyle birlikte kendi notlarına eklenir.")
        : t("Dosyayı alan kişi Robz Notes'ta açınca sayfa, resimleriyle birlikte kendi notlarına eklenir.")),
      n.locked && h("p", { class: "warn" }, t("Bu sayfa kilitli. Dosyayı alan kişi onu parolasız açar.")),
      hasSecret && h("p", { class: "warn" }, t("Bu sayfada örtülü metin var. Paylaştığın kişi onu açıkça görebilir.")),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "btn", onclick: async () => {
          dlg.close();
          const text = `${titleInput.value}\n\n${ed.getText({ blockSeparator: "\n" })}`.trim();
          await navigator.clipboard.writeText(text).then(() => toast(t("Metin kopyalandı")), fail);
        } }, t("Metni kopyala")),
        h("button", { type: "button", class: "btn", onclick: async () => {
          dlg.close();
          const text = `${titleInput.value ? `# ${titleInput.value}\n\n` : ""}${ed.getMarkdown()}`;
          await navigator.clipboard.writeText(text).then(() => toast(t("Markdown kopyalandı")), fail);
        } }, t("Markdown kopyala")),
        h("button", { type: "button", class: "btn primary", onclick: async () => {
          dlg.close();
          try {
            if (await api.exportNotes([n.id], n.title.trim() || t("Sayfa"))) toast(t("Dosya kaydedildi"));
          } catch (e) {
            fail(e);
          }
        } }, t("Dosya olarak kaydet")))),
    t("Sayfayı paylaş"),
  );
}

async function afterImport(ids: string[]) {
  if (!ids.length) return;
  if (IS_PANE) return void askMain("imported", ids.join());
  await flush();
  await reload();
  categories = await api.categories();
  view = { kind: "all" };
  clearSearch();
  await openNote(ids[0]);
  toast(ids.length === 1 ? t("Sayfa eklendi") : t("{0} sayfa eklendi", ids.length));
}

const importFile = (file: File) => api.importData(file).then(afterImport, fail);

// ---- Bağlantılar ----

function followLink(href: string) {
  if (!href.startsWith(NOTE_LINK)) return void api.openLink(href).catch(fail);
  const id = href.slice(NOTE_LINK.length);
  if (notes.has(id)) void openNote(id);
  else toast(t("Bağlantının gösterdiği sayfa silinmiş."));
}

const linkTitle = (href: string) => {
  const target = href.startsWith(NOTE_LINK) && notes.get(href.slice(NOTE_LINK.length));
  return target ? fullHeading(target) : href;
};

function linkForm(at: DOMRect) {
  const selected = !ed.state.selection.empty || ed.isActive("link");
  const input = h("input", { type: "text", class: "field", placeholder: t("Adres yaz veya sayfa ara"), "aria-label": t("Bağlantı adresi veya sayfa adı"), autocomplete: "off", spellcheck: "false" });
  const options = h("div", { class: "options" });
  const old = ed.getAttributes("link").href as string | undefined;
  if (old && !old.startsWith(NOTE_LINK)) input.value = old;

  const apply = (href: string, label: string) => {
    closePopover();
    const chain = sheet.chain();
    if (selected) chain.extendMarkRange("link").setLink({ href }).run();
    else chain.insertContent([{ type: "text", text: label, marks: [{ type: "link", attrs: { href } }] }, { type: "text", text: " " }]).run();
  };
  const asUrl = (v: string) => (/^(https?:\/\/|mailto:)/i.test(v) ? v : /^[^\s@]+@[^\s@]+\.\w+$/.test(v) ? `mailto:${v}` : /^[^\s]+\.[^\s]{2,}$/.test(v) ? `https://${v}` : null);
  const draw = () => {
    const v = input.value.trim();
    const q = v.toLocaleLowerCase("tr");
    const url = asUrl(v);
    const pages = [...notes.values()]
      .filter((n) => isAlive(n) && n.id !== current && fullHeading(n).toLocaleLowerCase("tr").includes(q))
      .sort((a, b) => b.updated - a.updated)
      .slice(0, 6);
    options.replaceChildren(
      ...(url ? [h("button", { type: "button", onclick: () => apply(url, v) }, icon(ExternalLink, 16), h("span", { class: "grow" }, url))] : []),
      ...pages.map((n) => h("button", { type: "button", onclick: () => apply(NOTE_LINK + n.id, heading(n)) }, icon(Files, 16), h("span", { class: "grow" }, fullHeading(n)))),
    );
    if (!options.children.length) options.append(h("p", {}, t("Adres ornek.com gibi yazılmalı.")));
  };
  input.addEventListener("input", draw);
  draw();
  popover(at, h("form", { class: "form", onsubmit: (e: Event) => {
    e.preventDefault();
    options.querySelector("button")?.click();
  } }, input, options));
  input.focus();
}

function renderContextBar() {
  const live = note()?.trashed === null;
  if (live && ed.isActive("image")) {
    const width = ed.getAttributes("image").width;
    linkBar.replaceChildren(
      h("span", {}, t("Resim genişliği")),
      ...[25, 50, 75, 100].map((w) =>
        h("button", { type: "button", class: "btn small", "aria-pressed": String(w === width), onclick: () => sheet.chain().updateAttributes("image", { width: w }).run() }, lang === "tr" ? `%${w}` : `${w}%`)),
      iconButton(Trash2, t("Resmi kaldır"), () => sheet.chain().deleteSelection().run()),
    );
    linkBar.hidden = false;
  } else if (live && ed.isActive("link")) {
    const href = ed.getAttributes("link").href as string;
    linkBar.replaceChildren(
      h("span", { class: "grow ellipsis" }, linkTitle(href)),
      h("button", { type: "button", class: "btn small", onclick: () => followLink(href) }, t("Aç")),
      h("button", { type: "button", class: "btn small", onclick: (e: Event) => linkForm(rect(e)) }, t("Değiştir")),
      iconButton(Unlink, t("Bağlantıyı kaldır"), () => sheet.chain().extendMarkRange("link").unsetLink().run()),
    );
    linkBar.hidden = false;
  } else if (live && ed.isActive("table")) {
    const act = (label: string, run: () => void, props = {}) => h("button", { type: "button", class: "btn small", onmousedown: (e: Event) => e.preventDefault(), onclick: run, ...props }, label);
    linkBar.replaceChildren(
      act(t("Satır ekle"), () => sheet.chain().addRowAfter().run()),
      act(t("Sütun ekle"), () => sheet.chain().addColumnAfter().run()),
      act(t("Satırı sil"), () => sheet.chain().deleteRow().run()),
      act(t("Sütunu sil"), () => sheet.chain().deleteColumn().run()),
      act(t("Başlık satırı"), () => sheet.chain().toggleHeaderRow().run()),
      iconButton(Trash2, t("Tabloyu kaldır"), () => sheet.chain().deleteTable().run()),
    );
    linkBar.hidden = false;
  } else linkBar.hidden = true;
}

// ---- Araç çubuğu ----

interface Tool { icon: IconNode; label: string; run: (e: MouseEvent) => void; on?: () => boolean; off?: () => boolean; caret?: boolean }

const block = (e: MouseEvent) => {
  const c = () => sheet.chain();
  menu(rect(e), [
    { label: t("Metin"), icon: Pilcrow, checked: ed.isActive("paragraph"), run: () => c().setParagraph().run() },
    { label: t("Büyük başlık"), icon: Heading1, checked: ed.isActive("heading", { level: 1 }), run: () => c().setHeading({ level: 1 }).run() },
    { label: t("Orta başlık"), icon: Heading2, checked: ed.isActive("heading", { level: 2 }), run: () => c().setHeading({ level: 2 }).run() },
    { label: t("Küçük başlık"), icon: Heading3, checked: ed.isActive("heading", { level: 3 }), run: () => c().setHeading({ level: 3 }).run() },
    { label: t("Alıntı"), icon: Quote, checked: ed.isActive("blockquote"), run: () => c().toggleBlockquote().run() },
  ]);
};
const align = (name: string, ic: IconNode, value: string): Tool => ({
  icon: ic, label: name, on: () => ed.isActive({ textAlign: value }), run: () => sheet.chain().setTextAlign(value).run(),
});

const today = () => sheet.chain().insertContent(`${fmtFull.format(Date.now())} `).run();
const addImage = () => api.pickImage().then((asset) => {
  if (asset) sheet.chain().insertContent({ type: "image", attrs: { asset } }).run();
}, fail);

/** "Ekle" menüsü ve "/" menüsü aynı listeyi kullanır. */
const blocks: Block[] = [
  { label: t("Büyük başlık"), icon: Heading1, words: "h1 heading başlık", run: () => sheet.chain().setHeading({ level: 1 }).run() },
  { label: t("Orta başlık"), icon: Heading2, words: "h2 heading başlık", run: () => sheet.chain().setHeading({ level: 2 }).run() },
  { label: t("Küçük başlık"), icon: Heading3, words: "h3 heading başlık", run: () => sheet.chain().setHeading({ level: 3 }).run() },
  { label: t("Yapılacaklar listesi"), icon: ListChecks, words: "todo task görev", run: () => sheet.chain().toggleTaskList().run() },
  { label: t("Madde listesi"), icon: List, run: () => sheet.chain().toggleBulletList().run() },
  { label: t("Numaralı liste"), icon: ListOrdered, run: () => sheet.chain().toggleOrderedList().run() },
  { label: t("Tablo"), icon: Table, words: "table tablo", run: () => sheet.chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
  { label: t("Açılır bölüm"), icon: ListCollapse, words: "gizle details toggle", run: () => sheet.chain().setDetails().run() },
  { label: t("Alıntı"), icon: Quote, run: () => sheet.chain().toggleBlockquote().run() },
  { label: t("Kod bloğu"), icon: SquareCode, words: "code kod", run: () => sheet.chain().toggleCodeBlock().run() },
  { label: t("Ayırıcı çizgi"), icon: Minus, run: () => sheet.chain().setHorizontalRule().run() },
  { label: t("Resim"), icon: ImagePlus, run: addImage },
  { label: t("Bugünün tarihi"), icon: CalendarPlus, run: today },
  { label: t("Alt sayfa"), icon: FilePlus2, run: () => void newChild() },
];

const sizeMenu = (e: MouseEvent) => {
  const now = ed.getAttributes("size").size as Size | undefined;
  menu(rect(e), [
    { label: t("Normal"), checked: !now, run: () => sheet.chain().setSize(null).run() },
    ...(Object.keys(SIZES) as Size[]).map((s) => ({ label: SIZES[s], checked: s === now, run: () => sheet.chain().setSize(s).run() })),
  ]);
};
const moreFormats = (e: MouseEvent) =>
  menu(rect(e), [
    { label: t("Üst simge"), icon: Superscript, checked: ed.isActive("superscript"), run: () => sheet.chain().toggleSuperscript().run() },
    { label: t("Alt simge"), icon: Subscript, checked: ed.isActive("subscript"), run: () => sheet.chain().toggleSubscript().run() },
    { label: t("Kod"), icon: Code, checked: ed.isActive("code"), run: () => sheet.chain().toggleCode().run() },
    null,
    { label: t("Biçimi temizle"), icon: RemoveFormatting, run: () => sheet.chain().unsetAllMarks().clearNodes().run() },
  ]);

const tools: Tool[][] = [
  [
    { icon: Undo2, label: t("Geri al (Ctrl+Z)"), off: () => !ed.can().undo(), run: () => sheet.chain().undo().run() },
    { icon: Redo2, label: t("Yinele (Ctrl+Y)"), off: () => !ed.can().redo(), run: () => sheet.chain().redo().run() },
  ],
  [
    { icon: Pilcrow, label: t("Metin türü"), caret: true, on: () => ed.isActive("heading") || ed.isActive("blockquote"), run: block },
    { icon: ALargeSmall, label: t("Yazı boyutu"), caret: true, on: () => ed.isActive("size"), run: sizeMenu },
    { icon: Bold, label: t("Kalın (Ctrl+B)"), on: () => ed.isActive("bold"), run: () => sheet.chain().toggleBold().run() },
    { icon: Italic, label: t("İtalik (Ctrl+I)"), on: () => ed.isActive("italic"), run: () => sheet.chain().toggleItalic().run() },
    { icon: Underline, label: t("Altı çizili (Ctrl+U)"), on: () => ed.isActive("underline"), run: () => sheet.chain().toggleUnderline().run() },
    { icon: Strikethrough, label: t("Üstü çizili"), on: () => ed.isActive("strike"), run: () => sheet.chain().toggleStrike().run() },
    { icon: Baseline, label: t("Yazı rengi"), caret: true, on: () => ed.isActive("ink"), run: (e) =>
      pickColor(rect(e), ed.getAttributes("ink").color ?? null, (c) => sheet.chain().setInk(c).run()) },
    { icon: Highlighter, label: t("Vurgulama rengi"), caret: true, on: () => ed.isActive("marker"), run: (e) =>
      pickColor(rect(e), ed.getAttributes("marker").color ?? null, (c) => sheet.chain().setMarker(c).run()) },
    { icon: RemoveFormatting, label: t("Diğer biçimler"), caret: true, on: () => ed.isActive("superscript") || ed.isActive("subscript") || ed.isActive("code"), run: moreFormats },
  ],
  [
    align(t("Sola hizala"), AlignLeft, "left"),
    align(t("Ortala"), AlignCenter, "center"),
    align(t("Sağa hizala"), AlignRight, "right"),
    align(t("İki yana yasla"), AlignJustify, "justify"),
  ],
  [
    { icon: List, label: t("Madde listesi"), on: () => ed.isActive("bulletList"), run: () => sheet.chain().toggleBulletList().run() },
    { icon: ListOrdered, label: t("Numaralı liste"), on: () => ed.isActive("orderedList"), run: () => sheet.chain().toggleOrderedList().run() },
    { icon: ListChecks, label: t("Yapılacaklar listesi"), on: () => ed.isActive("taskList"), run: () => sheet.chain().toggleTaskList().run() },
  ],
  [
    { icon: Link, label: t("Bağlantı (Ctrl+K)"), on: () => ed.isActive("link"), run: (e) => linkForm(rect(e)) },
    { icon: ImagePlus, label: t("Resim ekle"), run: addImage },
    { icon: Plus, label: t("Ekle (/)"), caret: true, run: (e) => menu(rect(e), blocks) },
    { icon: EyeOff, label: t("Seçili metni ört"), on: () => ed.isActive("secret"), run: () => {
      if (ed.state.selection.empty && !ed.isActive("secret")) toast(t("Önce örtmek istediğin metni seç."));
      else if (ed.state.selection.empty) sheet.chain().extendMarkRange("secret").toggleSecret().run();
      else sheet.chain().toggleSecret().run();
    } },
  ],
];

const toolButtons = tools.map((g) =>
  g.map((t) => {
    const b = iconButton(t.icon, t.label, t.run, { onmousedown: (e: Event) => e.preventDefault() });
    if (t.caret) b.append(icon(ChevronDown, 12));
    return { t, b };
  }),
);
toolbar.append(...toolButtons.map((g) => h("div", { class: "tool-group" }, ...g.map((x) => x.b))));

let frame = 0;
function scheduleToolbar() {
  if (!frame) frame = requestAnimationFrame(renderToolbar);
}
function renderToolbar() {
  cancelAnimationFrame(frame);
  frame = 0;
  const locked = note()?.trashed !== null;
  for (const { t, b } of toolButtons.flat()) {
    if (t.on) b.setAttribute("aria-pressed", String(!locked && t.on()));
    b.disabled = locked || !!t.off?.();
  }
  renderContextBar();
}

// ---- Hızlı geçiş ----

function switcher() {
  const input = h("input", { type: "text", class: "field big", placeholder: t("Hangi sayfaya geçmek istiyorsun?"), "aria-label": t("Sayfa adı"), autocomplete: "off", spellcheck: "false" });
  const options = h("div", { class: "options" });
  let sel = 0;
  let found: Summary[] = [];
  const pick = (n?: Summary) => {
    if (!n) return;
    dlg.close();
    void openNote(n.id, "body");
  };
  const draw = () => {
    options.replaceChildren(
      ...found.map((n, i) => {
        const cat = categories.find((c) => c.id === rootOf(n).category);
        return h("button", { type: "button", "aria-selected": String(i === sel), onclick: () => pick(n) },
          dot(rootOf(n).color), h("span", { class: "grow" }, fullHeading(n)), cat && h("span", { class: "muted" }, cat.name));
      }),
    );
    if (!found.length) options.append(h("p", {}, t("Eşleşen sayfa yok.")));
    options.children[sel]?.scrollIntoView({ block: "nearest" });
  };
  let seq = 0;
  const refresh = async () => {
    const mine = ++seq;
    const q = input.value.trim();
    const alive = [...notes.values()].filter(isAlive).sort((a, b) => b.updated - a.updated);
    let next = alive;
    if (q) {
      const ids = new Set(await api.search(q));
      const inTitle = (n: Summary) => heading(n).toLocaleLowerCase("tr").includes(q.toLocaleLowerCase("tr"));
      next = alive.filter((n) => ids.has(n.id)).sort((a, b) => Number(inTitle(b)) - Number(inTitle(a)));
    }
    if (mine !== seq) return;
    found = next.slice(0, 12);
    sel = 0;
    draw();
  };
  input.addEventListener("input", () => void refresh());
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + found.length) % Math.max(1, found.length);
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      pick(found[sel]);
    }
  });
  const dlg = dialog(h("div", { class: "switcher" }, input, options), t("Sayfaya geç"));
  void flush().then(refresh);
}

function step(delta: number) {
  const all = visibleNotes();
  const open = note();
  if (!open) return;
  const at = all.findIndex((n) => n.id === open.id);
  const next = all[(at < 0 ? all.findIndex((n) => n.id === rootOf(open).id) : at) + delta];
  if (next) void openNote(next.id);
}

// ---- Ayarlar ----

function applyLook() {
  const light = settings.theme === "light" || (settings.theme === "system" && matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
  document.documentElement.style.setProperty("--text-size", `${settings.textSize}px`);
}

async function updateSettings(change: Partial<Settings>) {
  const next = { ...settings, ...change };
  try {
    await api.saveSettings(next);
    settings = next;
    applyLook();
    updateCurtain();
    if (current) await reopen();
    else await settle();
    renderMeta();
    if (paneActive) void emitTo("pane", "settings-changed");
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

const languageMenu = (at: DOMRect) =>
  menu(at, (Object.keys(LANGUAGES) as Lang[]).map((code) => ({ label: LANGUAGES[code], flag: code, checked: code === lang, run: () => void setLanguage(code) })));

/** Metinler çizilirken seçildiği için dil değişince iki pencere de yeniden yüklenir. */
async function setLanguage(language: Settings["language"]) {
  await flush();
  if (dirty || !(await updateSettings({ language }))) return;
  if ((await api.language()) === lang) return panel?.open ? (panel.close(), openSettings()) : undefined;
  if (paneActive) await flushPane();
  await emitTo("pane", "language-changed");
  if (panel?.open) sessionStorage.setItem("settings", "1");
  location.reload();
}

let panel: HTMLDialogElement | null = null;
function openSettings() {
  if (panel?.open) return;
  panel = dialog(
    settingsPanel({
      get: () => settings,
      status: () => status,
      os: boot.os,
      version: boot.version,
      update: updateSettings,
      vault,
      checkUpdate: () => void checkUpdate(true),
      history: () => historyBox(boot.version, (d) => fmtFull.format(d)),
      setLanguage: (language) => void setLanguage(language),
      close: () => panel?.close(),
      importFiles: () => {
        panel?.close();
        api.importPick().then(afterImport, fail);
      },
      backup: async () => {
        await flush();
        const day = new Date().toLocaleDateString("sv");
        api.exportNotes(null, t("Robz Notes yedek {0}", day)).then((ok) => ok && toast(t("Yedek kaydedildi")), fail);
      },
    }),
    t("Ayarlar"),
  );
  panel.classList.add("wide");
}

// ---- Güncelleme ----

let update: UpdateInfo | null = null;

/** Elle denetlenmediyse bağlantı hatası sessizce geçilir. */
async function checkUpdate(asked = false) {
  if (!asked && !settings.checkUpdates) return;
  try {
    update = await api.checkUpdate();
  } catch (e) {
    if (asked) fail(e);
    return;
  }
  updateButton.hidden = !update;
  if (update) updateButton.querySelector("span")!.textContent = t("Yeni sürüm: {0}", update.version);
  if (asked) update ? openUpdate() : toast(t("En yeni sürümü kullanıyorsun."));
}

function openUpdate() {
  if (!update) return;
  updateBox(update, boot.version, async () => {
    await flush();
    if (paneActive) await flushPane();
    return !dirty;
  });
}

// ---- Genel olaylar ----

function toggleList() {
  if (IS_PANE) return void askMain("list");
  if (innerWidth <= 760) $app.classList.toggle("list-open");
  else $app.classList.toggle("focus-mode");
}

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLocaleLowerCase("en");
  if (e.altKey && !mod && (e.key === "ArrowDown" || e.key === "ArrowUp") && !document.querySelector("dialog")) {
    e.preventDefault();
    const delta = e.key === "ArrowDown" ? 1 : -1;
    if (IS_PANE) void askMain(delta > 0 ? "next" : "previous");
    else step(delta);
    return;
  }
  if (e.key === "F5" || e.key === "F3" || (mod && ["r", "g", "j"].includes(key) && !e.shiftKey)) return e.preventDefault();
  // Yenileme kısayolu; düzenleyicide sağa hizalar.
  if (mod && e.shiftKey && key === "r" && !body.contains(e.target as Node)) return e.preventDefault();
  if (mod && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp") && !document.querySelector("dialog")) {
    e.preventDefault();
    e.stopPropagation();
    return stepChild(e.key === "PageUp" || e.shiftKey ? -1 : 1);
  }
  if (!mod || e.altKey) return;
  const run: Record<string, () => void> = {
    n: () => void newNote(),
    p: () => (IS_PANE ? void askMain("switch") : switcher()),
    f: () => (IS_PANE ? void askMain("search") : focusSearch()),
    t: () => void newChild(),
    k: () => !paneActive && note()?.trashed === null && linkForm(caretRect()),
    ",": () => (IS_PANE ? void askMain("settings") : openSettings()),
    "\\": toggleList,
    s: () => void flush(),
    l: () => void lockNow(),
  };
  const action = e.shiftKey ? (key === "h" ? () => void toggleShield() : undefined) : run[key];
  // AltGr'siz Türkçe klavyede ters bölü yok; fiziksel tuşu da kabul et.
  const chosen = action ?? (!e.shiftKey && e.code === "Backslash" ? toggleList : undefined);
  if (!chosen) return;
  e.preventDefault();
  e.stopPropagation();
  if (document.querySelector("dialog") && key !== "s") return;
  chosen();
}, true);

function focusSearch() {
  $app.classList.remove("focus-mode");
  $app.classList.add("list-open");
  searchInput.select();
  searchInput.focus();
}

function caretRect() {
  const c = ed.view.coordsAtPos(ed.state.selection.from);
  return new DOMRect(c.left, c.top, 0, c.bottom - c.top);
}

// Tarayıcının sağ tık menüsü ayrı bir penceredir ve yayında görünür; yerine kendi menümüz açılır.
document.addEventListener("contextmenu", (e) => {
  if (e.defaultPrevented) return;
  e.preventDefault();
  const at = new DOMRect(e.clientX, e.clientY, 0, 0);
  const field = (e.target as Element).closest<HTMLInputElement>("input[type=text]");
  const inEditor = body.contains(e.target as Node);
  if (!field && !inEditor) return;
  const readOnly = field ? field.readOnly : !ed.isEditable;
  const back = () => (field ? field.focus() : sheet.focusAt());
  const paste = async () => {
    const text = await api.readClipboard();
    back();
    if (field) document.execCommand("insertText", false, text);
    else ed.view.pasteText(text);
  };
  const items: (Item | null)[] = [
    { label: t("Kopyala"), icon: Copy, hint: "Ctrl+C", run: () => { back(); document.execCommand("copy"); } },
  ];
  if (!readOnly) {
    items.unshift({ label: t("Kes"), icon: Scissors, hint: "Ctrl+X", run: () => { back(); document.execCommand("cut"); } });
    items.push({ label: t("Yapıştır"), icon: Clipboard, hint: "Ctrl+V", run: () => void paste().catch(fail) });
  }
  menu(at, items);
});

addEventListener("blur", () => void flush());
matchMedia("(prefers-color-scheme: light)").addEventListener("change", applyLook);

for (const type of ["dragover", "drop"] as const) {
  document.addEventListener(type, (e) => {
    e.preventDefault();
    if (type === "drop") [...(e.dataTransfer?.files ?? [])].filter((f) => f.name.endsWith(".robznote")).forEach(importFile);
  });
}

listPane.prepend(iconButton(ChevronLeft, t("Sayfaya dön"), () => $app.classList.remove("list-open"), { class: "icon-btn list-close" }));

/** Diğer pencere bir şey değiştirdi. */
async function refresh() {
  await reload();
  categories = await api.categories();
  if (IS_PANE) return render();
  if (hits) hits = new Set(await api.search(query));
  render();
  // Paneldeki "yayında göster" sayfayı bu pencereye geri taşır.
  if (current && notes.has(current) && usesPane(note()) !== paneActive) await openNote(current);
}

const paneCommands: Record<string, (id: string) => unknown> = {
  open: (id) => openNote(id, "body"),
  new: newNote,
  switch: switcher,
  search: focusSearch,
  settings: openSettings,
  shield: toggleShield,
  list: toggleList,
  next: () => step(1),
  previous: () => step(-1),
  trash: (id) => trash(notes.get(id)!),
  restore: (id) => restore(notes.get(id)!),
  delete: (id) => deleteForever(notes.get(id)!),
  imported: (ids) => afterImport(ids.split(",")),
};

async function startMain() {
  boot = await api.boot();
  settings = boot.settings;
  notes = new Map(boot.notes.map((n) => [n.id, n]));
  categories = boot.categories;
  applyLook();

  await listen<ShieldStatus>("pane-status", (e) => {
    if (!paneActive) return;
    status = e.payload;
    renderShutter();
    if (!status.active && status.support !== "none") toast(t("Gizleme uygulanamadığı için sayfa açılmadı."));
  });
  await listen<{ cmd: string; id: string }>("pane-command", (e) => void paneCommands[e.payload.cmd]?.(e.payload.id));
  watchLayers((open) => {
    if (paneActive) void api.paneSuspend(open);
  });
  new ResizeObserver(() => {
    if (paneActive) void api.paneRect(sheetRect());
  }).observe(sheetPane);

  const alive = visibleNotes();
  const first = boot.last && notes.get(boot.last)?.trashed === null ? boot.last : alive[0]?.id;
  if (first) await openNote(first);
  else await closeNote();
  await api.ready();
  // Kullanıcı bu arada bir şeye tıkladıysa ya da sayfa açtıysa imleç elinden alınmaz.
  if (first && current === first && !paneActive && !sealed && document.activeElement === document.body) sheet.focusAt("end");
  await listen("vault-idle", () => void lockNow());

  if (sessionStorage.getItem("settings")) {
    sessionStorage.removeItem("settings");
    openSettings();
  }

  if (boot.updatedFrom) historyBox(boot.version, (d) => fmtFull.format(d), true);
  void checkUpdate();
  setInterval(() => void checkUpdate(), 24 * 3600 * 1000);

  await listen<string[]>("imported", (e) => void afterImport(e.payload));
  await listen<string>("import-failed", (e) => fail(e.payload));
  const win = getCurrentWindow();
  await win.onCloseRequested(async (e) => {
    e.preventDefault();
    await flush();
    if (paneActive) await flushPane();
    if (dirty && !(await confirmBox(t("Son değişiklik kaydedilemedi"), t("Kapatırsan bu sayfadaki son yazdıkların kaybolur."), t("Yine de kapat")))) return;
    await win.destroy();
  });
}

/** Panelin son yazılanı kaydetmesini bekler; panel yanıt vermezse kapanışı kilitlemez. */
function flushPane() {
  return new Promise<void>((done) => {
    setTimeout(done, 1500);
    void once("pane-flushed", () => done()).then(() => emitTo("pane", "pane-flush"));
  });
}

async function startPane() {
  $app.classList.add("pane");
  const load = async (id: string) => {
    await flush();
    [settings, categories] = await Promise.all([api.settings(), api.categories()]);
    await reload();
    applyLook();
    current = id;
    await openNote(id);
    await painted();
    await api.paneShown(id);
    await painted();
    await api.paneFocus();
    const n = note();
    if (sealed) emptyState.querySelector("input")?.focus();
    else if (n?.parent && !n.title && !n.snippet && ed.isEmpty) titleInput.focus();
    else sheet.focusAt("end");
  };
  boot = { paneWorks: true } as Boot;
  settings = await api.settings();
  await listen<string>("pane-open", (e) => void load(e.payload));
  await listen("pane-close", async () => {
    await flush();
    closePopover();
    document.querySelectorAll("dialog").forEach((d) => d.close());
    // Bu arada yeni bir gizli sayfa istenmişse onu silme.
    if (!(await api.paneCurrent())) await closeNote();
  });
  await listen("pane-flush", async () => {
    await flush();
    await emitTo("main", "pane-flushed");
  });
  await listen<string>("pane-share", (e) => {
    const n = notes.get(e.payload);
    if (n && n.id === current) void share(n);
  });
  await listen("language-changed", () => flush().then(() => location.reload()));
  await listen("settings-changed", async () => {
    settings = await api.settings();
    applyLook();
  });
  const id = await api.paneCurrent();
  if (id) await load(id);
}

async function start() {
  initTips();
  await listen("focus-changed", () => settings && updateCurtain());
  await listen("vault-changed", vaultChanged);
  await listen("notes-changed", () => void refresh().catch(fail));
  await (IS_PANE ? startPane() : startMain());
  updateCurtain();
}

start().catch((e) => {
  fail(e);
  if (!IS_PANE) void api.ready();
});
