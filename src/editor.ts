import { Editor, Mark, Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { COLORS, api, imageUrl, type Color } from "./api";
import { fail, toast } from "./dom";

export const NOTE_LINK = "robz://note/";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    ink: { setInk: (color: Color | null) => ReturnType };
    secret: { toggleSecret: () => ReturnType };
  }
}

/** Yazı rengi. Değer yerine ad saklanır; koyu ve açık temada ayrı ton kullanılır. */
const Ink = Mark.create({
  name: "ink",
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-ink"),
        renderHTML: ({ color }) => (COLORS.includes(color) ? { "data-ink": color } : {}),
      },
    };
  },
  parseHTML: () => [{ tag: "span[data-ink]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", HTMLAttributes, 0],
  addCommands() {
    return {
      setInk:
        (color) =>
        ({ commands }) =>
          color ? commands.setMark(this.name, { color }) : commands.unsetMark(this.name),
    };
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

export interface EditorHooks {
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
      Placeholder.configure({ placeholder: "Yazmaya başla" }),
      Ink,
      Secret,
      Image,
    ],
    editorProps: {
      attributes: { class: "prose", spellcheck: "false", "aria-label": "Sayfa içeriği" },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])].filter((f) => f.type.startsWith("image/"));
        if (!files.length) return false;
        void insertImages(files);
        return true;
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
          api.copySecret(secret.textContent ?? "").then(() => toast("Gizli metin kopyalandı"), fail);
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
        toast("Bu sayfanın içeriği okunamadı. Üzerine yazılmaması için kilitlendi.");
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
