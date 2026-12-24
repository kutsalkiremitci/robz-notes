import { Editor, Extension, Mark, Node, mergeAttributes, type JSONContent, type Range } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Details, DetailsContent, DetailsSummary } from "@tiptap/extension-details";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { Markdown } from "@tiptap/markdown";
import { Placeholder } from "@tiptap/extensions";
import Suggestion from "@tiptap/suggestion";
import type { IconNode } from "lucide";
import { api, imageUrl, isColor, isHex, type Color } from "./api";
import { fail, h, icon, toast } from "./dom";
import { t } from "./i18n";

export const NOTE_LINK = "robz://note/";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    ink: { setInk: (color: Color | null) => ReturnType };
    marker: { setMarker: (color: Color | null) => ReturnType };
    size: { setSize: (size: Size | null) => ReturnType };
    secret: { toggleSecret: () => ReturnType };
  }
}

export const SIZES = { small: t("Küçük"), large: t("Büyük"), huge: t("Çok büyük") } as const;
export type Size = keyof typeof SIZES;

/** Renkli işaret. Hazır renkler adıyla saklanır; koyu ve açık temada ayrı ton kullanılır. */
const colorMark = (name: "ink" | "marker", tag: string) =>
  Mark.create({
    name,
    addAttributes() {
      return {
        color: {
          default: null,
          parseHTML: (el) => el.getAttribute(`data-${name}`),
          renderHTML: ({ color }) =>
            !isColor(color) ? {} : { [`data-${name}`]: color, "data-color": isHex(color) ? "custom" : color, ...(isHex(color) && { style: `--c: ${color}` }) },
        },
      };
    },
    parseHTML: () => [{ tag: `${tag}[data-${name}]` }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  });

const Ink = colorMark("ink", "span").extend({
  addCommands() {
    return { setInk: (color) => ({ commands }) => (color ? commands.setMark("ink", { color }) : commands.unsetMark("ink")) };
  },
});

const Marker = colorMark("marker", "mark").extend({
  addCommands() {
    return { setMarker: (color) => ({ commands }) => (color ? commands.setMark("marker", { color }) : commands.unsetMark("marker")) };
  },
});

const FontSize = Mark.create({
  name: "size",
  addAttributes() {
    return {
      size: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-size"),
        renderHTML: ({ size }) => (size in SIZES ? { "data-size": size } : {}),
      },
    };
  },
  parseHTML: () => [{ tag: "span[data-size]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
  addCommands() {
    return { setSize: (size) => ({ commands }) => (size ? commands.setMark("size", { size }) : commands.unsetMark("size")) };
  },
});

/** Üstü örtülü metin: ekranda okunmaz, tıklanınca kopyalanır. */
const Secret = Mark.create({
  name: "secret",
  inclusive: false,
  parseHTML: () => [{ tag: "span[data-secret]" }],
  renderHTML: () => ["span", { "data-secret": "", class: "secret" }, 0],
  addCommands() {
    return {
      toggleSecret:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    };
  },
});

const Image = Node.create({
  name: "image",
  group: "block",
  draggable: true,
  addAttributes() {
    return {
      asset: { default: null, parseHTML: (el) => el.getAttribute("data-asset") },
      width: { default: 100, parseHTML: (el) => Number(el.getAttribute("data-width")) || 100 },
    };
  },
  parseHTML: () => [{ tag: "img[data-asset]" }],
  renderHTML: ({ node }) => {
    const { asset, width } = node.attrs;
    return ["img", mergeAttributes({ "data-asset": asset, "data-width": width, src: asset ? imageUrl(asset) : "", alt: "", class: "note-img" })];
  },
});

export interface Block {
  label: string;
  icon: IconNode;
  /** "/" menüsünde aranacak ek kelimeler */
  words?: string;
  run: () => void;
}

const plain = (s: string) => s.toLocaleLowerCase("tr").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("ı", "i");

/** Boş yere "/" yazınca açılan ekleme menüsü. */
const slashMenu = (blocks: () => Block[]) =>
  Extension.create({
    name: "slashMenu",
    addProseMirrorPlugins() {
      let box: HTMLElement | null = null;
      let items: Block[] = [];
      let sel = 0;
      let pick: (b: Block) => void = () => {};
      const draw = (at?: DOMRect | null) => {
        if (!box) return;
        box.hidden = !items.length;
        box.replaceChildren(
          ...items.map((b, i) =>
            h("button", { type: "button", "aria-selected": String(i === sel), onmousedown: (e: Event) => { e.preventDefault(); pick(b); } }, icon(b.icon, 16), h("span", { class: "grow" }, b.label))),
        );
        box.children[sel]?.scrollIntoView({ block: "nearest" });
        if (at) {
          const below = at.bottom + 6 + box.offsetHeight <= innerHeight;
          box.style.left = `${Math.max(8, Math.min(at.left, innerWidth - box.offsetWidth - 8))}px`;
          box.style.top = `${below ? at.bottom + 6 : Math.max(8, at.top - box.offsetHeight - 6)}px`;
        }
      };
      const close = () => {
        box?.remove();
        box = null;
      };
      return [
        Suggestion<Block>({
          editor: this.editor,
          char: "/",
          allow: ({ editor }) => !editor.isActive("codeBlock"),
          items: ({ query }) => blocks().filter((b) => plain(`${b.label} ${b.words ?? ""}`).includes(plain(query))),
          command: ({ editor, range, props }: { editor: Editor; range: Range; props: Block }) => {
            editor.chain().deleteRange(range).run();
            props.run();
          },
          render: () => ({
            onStart: (p) => {
              close();
              box = h("div", { class: "popover menu options slash" });
              document.body.append(box);
              [items, sel, pick] = [p.items, 0, (b) => p.command(b)];
              draw(p.clientRect?.());
            },
            onUpdate: (p) => {
              [items, sel, pick] = [p.items, 0, (b) => p.command(b)];
              draw(p.clientRect?.());
            },
            onKeyDown: ({ event }) => {
              if (!items.length) return false;
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                sel = (sel + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
                draw();
                return true;
              }
              if (event.key === "Enter" || event.key === "Tab") {
                pick(items[sel]);
                return true;
              }
              return false;
            },
            onExit: close,
          }),
        }),
      ];
    },
  });

/** Düz metin Markdown'a benziyor mu? Tek bir tire ya da yıldız yetmez. */
const looksLikeMarkdown = (t: string) =>
  /^#{1,6} \S|^```|^\s*[-*] \[[ xX]\] |^\|.+\|\s*\n\|[\s:|-]+\|/m.test(t) || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((https?:|mailto:)[^)\s]+\)/.test(t) || (t.match(/^\s*([-*+]|\d+\.) \S/gm)?.length ?? 0) > 1;

/** Markdown'daki resimler internetten yüklenmez, atlanır. */
function dropRemoteImages(node: JSONContent): JSONContent {
  if (!node.content) return node;
  return { ...node, content: node.content.filter((c) => c.type !== "image" || c.attrs?.asset).map(dropRemoteImages) };
}

export interface EditorHooks {
  blocks: () => Block[];
  onChange: () => void;
  onState: () => void;
  onLink: (href: string) => void;
  onImport: (file: File) => void;
}

const EMPTY: JSONContent = { type: "doc", content: [{ type: "paragraph" }] };

export function createEditor(element: HTMLElement, hooks: EditorHooks) {
  // Tiptap'in kendi focus() komutu odağı bir kare geç verir; o arada açılan bir kutudan
  // odağı geri çalıp yazılanı sayfaya düşürebilir. Bu yüzden odak hemen verilir.
  const focusAt = (where?: "start" | "end") => {
    editor.view.focus();
    if (where) editor.chain().setTextSelection(where === "start" ? 0 : editor.state.doc.content.size).scrollIntoView().run();
  };
  const chain = () => {
    editor.view.focus();
    return editor.chain();
  };

  const insertImages = async (files: File[], pos?: number) => {
    for (const file of files) {
      try {
        const asset = await api.addImage(file);
        const node = { type: "image", attrs: { asset } };
        if (pos === undefined) chain().insertContent(node).run();
        else chain().insertContentAt(pos, node).run();
      } catch (e) {
        fail(e);
      }
    }
  };

  const editor = new Editor({
    element,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true, defaultProtocol: "https", protocols: ["robz", "mailto"] },
      }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit.configure({ table: { resizable: true, cellMinWidth: 60 } }),
      Details.configure({ persist: true, HTMLAttributes: { class: "details" } }),
      DetailsSummary,
      DetailsContent,
      Subscript,
      Superscript,
      Markdown,
      Placeholder.configure({
        includeChildren: true,
        placeholder: ({ node }) => (node.type.name === "detailsSummary" ? t("Bölüm başlığı") : t("Yazmaya başla ya da / ile ekle")),
      }),
      slashMenu(hooks.blocks),
      Ink,
      Marker,
      FontSize,
      Secret,
      Image,
    ],
    editorProps: {
      attributes: { class: "prose", spellcheck: "false", "aria-label": t("Sayfa içeriği") },
      handlePaste: (_view, event) => {
        const data = event.clipboardData;
        const files = [...(data?.files ?? [])].filter((f) => f.type.startsWith("image/"));
        if (files.length) {
          void insertImages(files);
          return true;
        }
        const text = data?.getData("text/plain") ?? "";
        if (data?.getData("text/html") || editor.isActive("codeBlock") || !looksLikeMarkdown(text)) return false;
        const doc = dropRemoteImages(editor.markdown!.parse(text));
        return editor.commands.insertContent(doc.content ?? []);
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (moved || !files.length) return false;
        event.preventDefault();
        event.stopPropagation();
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        files.filter((f) => f.name.endsWith(".robznote")).forEach(hooks.onImport);
        void insertImages(files.filter((f) => f.type.startsWith("image/")), at);
        return true;
      },
      handleClick: (view, _pos, event) => {
        const target = event.target as HTMLElement;
        const secret = target.closest<HTMLElement>(".secret");
        if (secret && view.state.selection.empty) {
          api.copySecret(secret.textContent ?? "").then(() => toast(t("Gizli metin kopyalandı")), fail);
          return false;
        }
        const href = target.closest("a")?.getAttribute("href");
        if (href && (event.ctrlKey || event.metaKey || !view.editable)) {
          hooks.onLink(href);
          return true;
        }
        return false;
      },
    },
    onUpdate: hooks.onChange,
    onTransaction: hooks.onState,
  });

  // Bağlantıya düz tıklama pencereyi başka sayfaya götürmesin.
  element.addEventListener("click", (e) => {
    if ((e.target as Element).closest("a")) e.preventDefault();
  });
  element.addEventListener("auxclick", (e) => e.preventDefault());

  return {
    editor,
    chain,
    focusAt,
    load(doc: JSONContent, editable: boolean) {
      let node;
      try {
        node = editor.schema.nodeFromJSON(doc);
        node.check();
      } catch {
        node = editor.schema.nodeFromJSON(EMPTY);
        editable = false;
        toast(t("Bu sayfanın içeriği okunamadı. Üzerine yazılmaması için kilitlendi."));
      }
      editor.setEditable(editable, false);
      // Geri alma geçmişi bir önceki sayfaya uzanmasın diye durum baştan kurulur.
      const { state, view } = editor;
      view.updateState(
        (state.constructor as typeof import("@tiptap/pm/state").EditorState).create({ doc: node, plugins: state.plugins }),
      );
      hooks.onState();
    },
  };
}
