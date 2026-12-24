import { createElement as lucide, type IconNode } from "lucide";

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
  swatch?: string;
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
        it.swatch ? h("span", { class: "dot", "data-color": it.swatch }) : it.icon && icon(it.icon, 16),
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
          h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, "Vazgeç"),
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
