import { createElement as lucide, type IconNode } from "lucide";
import { COLORS, COLOR_NAMES, isHex, type Color } from "./api";
import { t, type Lang } from "./i18n";

type Child = Node | string | null | false | undefined;
type Props = Record<string, unknown>;

/** Küçük öğe kurucu. `on*` işlevleri dinleyici, diğerleri öznitelik olur. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

export function icon(node: IconNode, size = 18): SVGElement {
  return lucide(node, { width: size, height: size, "stroke-width": 1.75, "aria-hidden": "true" });
}

// Windows bayrak emojilerini çizmediği için bayraklar SVG'dir.
const FLAGS: Record<Lang, string> = {
  tr: `<path fill="#e30a17" d="M0 0h30v20H0z"/><circle cx="11" cy="10" r="5" fill="#fff"/><circle cx="12.25" cy="10" r="4" fill="#e30a17"/><path fill="#fff" d="m14.2 10 4.52-1.47-2.79 3.85V7.62l2.79 3.85z"/>`,
  en: `<path fill="#012169" d="M0 0h30v20H0z"/><path stroke="#fff" stroke-width="4" d="m0 0 30 20M30 0 0 20"/><path stroke="#c8102e" stroke-width="1.6" d="m0 0 30 20M30 0 0 20"/><path stroke="#fff" stroke-width="6.6" d="M15 0v20M0 10h30"/><path stroke="#c8102e" stroke-width="4" d="M15 0v20M0 10h30"/>`,
};
export const LANGUAGES: Record<Lang, string> = { en: "English", tr: "Türkçe" };
export function flag(code: Lang) {
  const el = h("span", { class: "flag", "aria-hidden": "true" });
  el.innerHTML = `<svg viewBox="0 0 30 20" width="21" height="14">${FLAGS[code]}</svg>`;
  return el;
}

export function setColor<T extends HTMLElement>(el: T, color: Color | null): T {
  if (color) el.dataset.color = isHex(color) ? "custom" : color;
  else delete el.dataset.color;
  if (isHex(color)) el.style.setProperty("--c", color);
  else el.style.removeProperty("--c");
  return el;
}

export const dot = (color: Color | null) => setColor(h("span", { class: "dot" }), color);

/**
 * Simge düğmesi. `title` özniteliği bilerek kullanılmıyor: tarayıcının ipucu
 * balonu ayrı bir pencere olduğu için yayında görünürdü.
 */
export function iconButton(node: IconNode, label: string, onclick: (e: MouseEvent) => void, props: Props = {}) {
  return h("button", { type: "button", class: "icon-btn", "aria-label": label, "data-tip": label, onclick, ...props }, icon(node));
}

// ---- İpucu ----

const tip = h("div", { class: "tip", role: "presentation" });
let tipTimer = 0;

export function initTips() {
  document.body.append(tip);
  const hide = () => {
    clearTimeout(tipTimer);
    tip.classList.remove("on");
  };
  document.addEventListener("pointerover", (e) => {
    const target = (e.target as Element).closest<HTMLElement>("[data-tip]");
    hide();
    if (!target) return;
    tipTimer = window.setTimeout(() => {
      if (!target.isConnected) return;
      tip.textContent = target.dataset.tip!;
      place(tip, target.getBoundingClientRect(), "center");
      tip.classList.add("on");
    }, 450);
  });
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
}

function place(el: HTMLElement, at: DOMRect, align: "start" | "center") {
  const { offsetWidth: w, offsetHeight: ht } = el;
  const x = align === "center" ? at.left + at.width / 2 - w / 2 : at.left;
  const below = at.bottom + 6;
  const y = below + ht > innerHeight - 8 ? Math.max(8, at.top - ht - 6) : below;
  el.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
  el.style.top = `${y}px`;
}

// ---- Açılır kutu ve menü ----

let layers = 0;
let onLayers: (open: boolean) => void = () => {};
/** Menü ya da soru kutusu açılınca ve hepsi kapanınca haber verir. */
export const watchLayers = (f: typeof onLayers) => void (onLayers = f);
function layer(change: 1 | -1) {
  layers += change;
  onLayers(layers > 0);
}

let closeCurrent: (() => void) | null = null;
export const closePopover = () => closeCurrent?.();

export function popover(at: DOMRect, content: HTMLElement, onclose?: () => void) {
  closePopover();
  const before = document.activeElement as HTMLElement | null;
  layer(1);
  content.classList.add("popover");
  document.body.append(content);
  place(content, at, "start");
  const outside = (e: Event) => {
    if (!content.contains(e.target as Node)) close();
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      before?.focus();
    }
  };
  function close() {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    layer(-1);
    content.remove();
    document.removeEventListener("pointerdown", outside, true);
    document.removeEventListener("keydown", key, true);
    removeEventListener("resize", close);
    onclose?.();
  }
  closeCurrent = close;
  document.addEventListener("pointerdown", outside, true);
  document.addEventListener("keydown", key, true);
  addEventListener("resize", close);
  return close;
}

export interface Item {
  label: string;
  icon?: IconNode;
  swatch?: Color | null;
  flag?: Lang;
  hint?: string;
  checked?: boolean;
  danger?: boolean;
  run: () => void;
}

/** `null` ayırıcı çizgidir. */
export function menu(at: DOMRect, items: (Item | null)[]) {
  const box = h("div", { class: "menu", role: "menu" });
  for (const it of items) {
    if (!it) {
      box.append(h("div", { class: "menu-line", role: "separator" }));
      continue;
    }
    box.append(
      h(
        "button",
        {
          type: "button",
          role: it.checked === undefined ? "menuitem" : "menuitemradio",
          "aria-checked": it.checked === undefined ? null : String(it.checked),
          class: it.danger ? "danger" : null,
          onclick: () => {
            closePopover();
            it.run();
          },
        },
        it.flag ? flag(it.flag) : it.swatch !== undefined ? dot(it.swatch) : it.icon && icon(it.icon, 16),
        h("span", { class: "grow" }, it.label),
        it.hint && h("kbd", {}, it.hint),
      ),
    );
  }
  box.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const all = [...box.querySelectorAll("button")];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length].focus();
  });
  popover(at, box);
  box.querySelector("button")?.focus();
}

// ---- Renk seçici ----

/** Hazır renkler ve RGB ile özel renk. İşletim sisteminin renk penceresi yayında görüneceği için kullanılmaz. */
export function colorField(now: Color | null, onpick: (c: Color | null, done: boolean) => void, live = false) {
  let color = now;
  const grid = h("div", { class: "swatches", role: "radiogroup", "aria-label": t("Renk") });
  const custom = h("div", { class: "rgb", hidden: !isHex(now) });
  let hex = isHex(now) ? now : "#5a9cf5";

  const draw = () =>
    grid.replaceChildren(
      ...[null, ...COLORS].map((c) =>
        h("button", { type: "button", role: "radio", class: "swatch", "aria-checked": String(c === color), "aria-label": c ? COLOR_NAMES[c] : t("Renksiz"), "data-tip": c ? COLOR_NAMES[c] : t("Renksiz"),
          onclick: () => {
            color = c;
            custom.hidden = true;
            draw();
            onpick(c, true);
          } }, dot(c))),
      h("button", { type: "button", role: "radio", class: "swatch", "aria-checked": String(isHex(color)), "aria-label": t("Özel renk"), "data-tip": t("Özel renk"),
        onclick: () => {
          custom.hidden = false;
          pickHex();
          custom.querySelector("input")?.focus();
        } }, h("span", { class: "dot rainbow" })),
    );

  const pickHex = () => {
    if (!live) return;
    color = hex;
    draw();
    onpick(hex, false);
  };
  const preview = dot(hex);
  const code = h("input", { type: "text", class: "field", "aria-label": t("Renk kodu"), maxlength: 7, spellcheck: "false", autocomplete: "off" });
  const channels = [t("Kırmızı"), t("Yeşil"), t("Mavi")].map((name, i) => {
    const props = { min: 0, max: 255, step: 1 };
    const range = h("input", { type: "range", ...props, "aria-label": name });
    const number = h("input", { type: "number", class: "field", ...props, "aria-label": t("{0} değeri", name) });
    const change = (value: string) => {
      const v = Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
      hex = `#${[0, 1, 2].map((k) => (k === i ? v.toString(16).padStart(2, "0") : hex.slice(1 + k * 2, 3 + k * 2))).join("")}`;
      sync();
      pickHex();
    };
    range.addEventListener("input", () => change(range.value));
    number.addEventListener("change", () => change(number.value));
    return { row: h("label", { class: "channel" }, h("span", {}, name), range, number), range, number, at: 1 + i * 2 };
  });
  const sync = () => {
    for (const c of channels) c.range.value = c.number.value = String(parseInt(hex.slice(c.at, c.at + 2), 16));
    code.value = hex;
    setColor(preview, hex);
  };
  code.addEventListener("input", () => {
    const v = code.value.startsWith("#") ? code.value : `#${code.value}`;
    if (!isHex(v)) return;
    hex = v.toLowerCase();
    const caret = code.selectionStart;
    sync();
    code.setSelectionRange(caret, caret);
    pickHex();
  });
  sync();
  custom.append(
    ...channels.map((c) => c.row),
    h("div", { class: "rgb-end" }, preview, code, !live && h("button", { type: "button", class: "btn small primary", onclick: () => onpick(hex, true) }, t("Uygula"))),
  );
  draw();
  return h("div", { class: "color-field" }, grid, custom);
}

export function pickColor(at: DOMRect, now: Color | null, run: (c: Color | null) => void) {
  popover(at, h("div", { class: "form" }, colorField(now, (c, done) => {
    if (!done) return;
    closePopover();
    run(c);
  })));
}

// ---- Pencere içi soru kutusu ----

export function dialog(content: HTMLElement, label: string) {
  const dlg = h("dialog", { "aria-label": label, class: "dialog" }, content);
  layer(1);
  dlg.addEventListener("close", () => {
    layer(-1);
    dlg.remove();
  });
  dlg.addEventListener("pointerdown", (e) => {
    if (e.target === dlg) dlg.close();
  });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

export function confirmBox(question: string, detail: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    let ok = false;
    const dlg = dialog(
      h(
        "div",
        { class: "ask" },
        h("h2", {}, question),
        h("p", {}, detail),
        h(
          "div",
          { class: "actions" },
          h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, t("Vazgeç")),
          h(
            "button",
            {
              type: "button",
              class: "btn danger",
              onclick: () => {
                ok = true;
                dlg.close();
              },
            },
            action,
          ),
        ),
      ),
      question,
    );
    dlg.addEventListener("close", () => resolve(ok));
  });
}

// ---- Bildirim ----

const toastBox = h("div", { class: "toasts", role: "status", "aria-live": "polite" });

export function toast(text: string, action?: { label: string; run: () => void }) {
  // Açık bir soru kutusu en üst katmandadır; bildirim onun içinde durmazsa arkada kalır.
  ([...document.querySelectorAll("dialog[open]")].pop() ?? document.body).append(toastBox);
  const el = h("div", { class: "toast" }, h("span", {}, text));
  if (action) {
    el.append(
      h(
        "button",
        {
          type: "button",
          onclick: () => {
            el.remove();
            action.run();
          },
        },
        action.label,
      ),
    );
  }
  toastBox.replaceChildren(el);
  setTimeout(() => el.remove(), action ? 7000 : 4000);
}

export const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e));
