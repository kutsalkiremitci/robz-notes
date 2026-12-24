import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { t, type Lang } from "./i18n";
import type { JSONContent } from "@tiptap/core";

export const COLOR_NAMES = {
  red: t("Kırmızı"),
  orange: t("Turuncu"),
  yellow: t("Sarı"),
  lime: t("Fıstık yeşili"),
  green: t("Yeşil"),
  teal: t("Turkuaz"),
  cyan: t("Camgöbeği"),
  blue: t("Mavi"),
  indigo: t("Çivit"),
  purple: t("Mor"),
  pink: t("Pembe"),
  gray: t("Gri"),
} as const;
/** Hazır bir renk adı ya da `#rrggbb`. */
export type Color = string;
export const COLORS = Object.keys(COLOR_NAMES) as (keyof typeof COLOR_NAMES)[];
export const isHex = (c: unknown): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
export const isColor = (c: unknown): c is Color => isHex(c) || (COLORS as unknown[]).includes(c);

export interface Summary {
  id: string;
  title: string;
  snippet: string;
  category: string | null;
  color: Color | null;
  starred: boolean;
  pinned: boolean;
  hidden: boolean;
  /** Kısa açıklama listede hiç gösterilmez. */
  quiet: boolean;
  /** Parolayla kilitli. */
  locked: boolean;
  parent: string | null;
  position: number;
  created: number;
  updated: number;
  trashed: number | null;
}

export interface Note extends Summary {
  /** Kilitli sayfanın kasası kapalıysa `null`. */
  doc: JSONContent | null;
}

export interface Category {
  id: string;
  name: string;
  color: Color | null;
}

export interface Settings {
  /** Boşsa sistem dili kullanılır. */
  language: "" | Lang;
  theme: "dark" | "light" | "system";
  shield: boolean;
  scope: "app" | "page";
  curtain: boolean;
  alwaysOnTop: boolean;
  shortcut: string;
  textSize: number;
  trashDays: number;
  checkUpdates: boolean;
  /** Dakika. 0: uygulama kapanana kadar. */
  lockAfter: number;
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
  /** Güncellemeden sonraki ilk açılışta bir önceki sürüm. */
  updatedFrom: string | null;
  os: string;
  version: string;
}

export interface VaultState {
  exists: boolean;
  unlocked: boolean;
  codesLeft: number;
  /** Kurtarma koduyla açıldı; yeni parola seçilmeli. */
  recovered: boolean;
}

export interface UpdateInfo {
  version: string;
  notes: string;
  canInstall: boolean;
}

export type Patch =
  | { field: "category"; value: string | null }
  | { field: "color"; value: Color | null }
  | { field: "starred" | "pinned" | "hidden" | "quiet" | "locked" | "trashed"; value: boolean };

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Bu pencere, gizli sayfanın içeriğini gösteren panel mi? (bkz. src-tauri/src/pane.rs) */
export const IS_PANE = "__ROBZ_PANE__" in window;

export const api = {
  language: () => invoke<Lang>("get_lang"),
  boot: () => invoke<Boot>("boot"),
  ready: () => invoke<void>("ready"),
  list: () => invoke<Summary[]>("list_notes"),
  open: (id: string) => invoke<Note>("open_note", { id }),
  settleShield: (id: string | null) => invoke<ShieldStatus>("settle_shield", { id }),
  create: (category: string | null, parent: string | null = null) => invoke<Summary>("create_note", { category, parent }),
  moveChild: (id: string, right: boolean) => invoke<void>("move_child", { id, right }),
  detachChild: (id: string) => invoke<Summary>("detach_child", { id }),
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
  guardShield: (on: boolean) => invoke<void>("guard_shield", { on }),
  vaultState: () => invoke<VaultState>("vault_state"),
  vaultCreate: (password: string) => invoke<string[]>("vault_create", { password }),
  vaultUnlock: (secret: string) => invoke<VaultState>("vault_unlock", { secret }),
  vaultLock: () => invoke<void>("vault_lock"),
  vaultPassword: (old: string, next: string) => invoke<void>("vault_password", { old, new: next }),
  vaultCodes: (password: string) => invoke<string[]>("vault_codes", { password }),
  touch: () => invoke<void>("touch"),
  checkUpdate: () => invoke<UpdateInfo | null>("check_update"),
  installUpdate: () => invoke<void>("install_update"),
  readClipboard: () => invoke<string>("read_clipboard"),
};

export const imageUrl = (id: string) => convertFileSrc(id, "robzimg");
