import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { JSONContent } from "@tiptap/core";

export const COLORS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type Color = (typeof COLORS)[number];
export const COLOR_NAMES: Record<Color, string> = {
  red: "Kırmızı",
  orange: "Turuncu",
  yellow: "Sarı",
  green: "Yeşil",
  blue: "Mavi",
  purple: "Mor",
};

export interface Summary {
  id: string;
  title: string;
  snippet: string;
  category: string | null;
  color: Color | null;
  starred: boolean;
  pinned: boolean;
  hidden: boolean;
  created: number;
  updated: number;
  trashed: number | null;
}

export interface Note extends Summary {
  doc: JSONContent;
}

export interface Category {
  id: string;
  name: string;
  color: Color | null;
}

export interface Settings {
  theme: "dark" | "light" | "system";
  shield: boolean;
  scope: "app" | "page";
  curtain: boolean;
  alwaysOnTop: boolean;
  shortcut: string;
  textSize: number;
  trashDays: number;
}

export interface ShieldStatus {
  want: boolean;
  active: boolean;
  support: "full" | "black" | "partial" | "none";
}

export interface Boot {
  settings: Settings;
  notes: Summary[];
  categories: Category[];
  last: string | null;
  paneWorks: boolean;
  os: string;
  version: string;
}

export type Patch =
  | { field: "category"; value: string | null }
  | { field: "color"; value: Color | null }
  | { field: "starred" | "pinned" | "hidden" | "trashed"; value: boolean };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Bu pencere, gizli sayfanın içeriğini gösteren panel mi? (bkz. src-tauri/src/pane.rs) */
export const IS_PANE = "__ROBZ_PANE__" in window;

export const api = {
  boot: () => invoke<Boot>("boot"),
  ready: () => invoke<void>("ready"),
  list: () => invoke<Summary[]>("list_notes"),
  open: (id: string) => invoke<Note>("open_note", { id }),
  settleShield: (id: string | null) => invoke<ShieldStatus>("settle_shield", { id }),
  create: (category: string | null) => invoke<Summary>("create_note", { category }),
  save: (id: string, title: string, doc: JSONContent) => invoke<Summary>("save_note", { id, title, doc }),
  patch: (id: string, patch: Patch) => invoke<Summary>("patch_note", { id, patch }),
  purge: (id: string | null) => invoke<void>("purge_trash", { id }),
  search: (query: string) => invoke<string[]>("search_notes", { query }),
  saveCategory: (id: string | null, name: string, color: Color | null) =>
    invoke<Category>("save_category", { id, name, color }),
  deleteCategory: (id: string) => invoke<void>("delete_category", { id }),
  addImage: async (file: Blob) => invoke<string>("add_image", new Uint8Array(await file.arrayBuffer())),
  pickImage: () => invoke<string | null>("pick_image"),
  exportNotes: (ids: string[] | null, name: string) => invoke<boolean>("export_notes", { ids, name }),
  importPick: () => invoke<string[]>("import_pick"),
  importData: async (file: Blob) => invoke<string[]>("import_data", new Uint8Array(await file.arrayBuffer())),
  saveSettings: (settings: Settings) => invoke<void>("save_settings", { settings }),
  openLink: (url: string) => invoke<void>("open_link", { url }),
  openDataFolder: () => invoke<void>("open_data_folder"),
  copySecret: (text: string) => invoke<void>("copy_secret", { text }),
  categories: () => invoke<Category[]>("list_categories"),
  settings: () => invoke<Settings>("get_settings"),
  focused: () => invoke<boolean>("app_focused"),
  focusMain: () => invoke<void>("focus_main"),
  paneOpen: (id: string, rect: Rect) => invoke<void>("pane_open", { id, rect }),
  paneCurrent: () => invoke<string | null>("pane_current"),
  paneShown: (id: string) => invoke<void>("pane_shown", { id }),
  paneFocus: () => invoke<void>("pane_focus"),
  paneClose: () => invoke<void>("pane_close"),
  paneRect: (rect: Rect) => invoke<void>("pane_rect", { rect }),
  paneSuspend: (on: boolean) => invoke<void>("pane_suspend", { on }),
  readClipboard: () => invoke<string>("read_clipboard"),
};

export const imageUrl = (id: string) => convertFileSrc(id, "robzimg");
