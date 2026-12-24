import { invoke } from "@tauri-apps/api/core";
import { EN } from "./en";

export type Lang = "tr" | "en";
export type Text = keyof typeof EN;

/** Arayüz çizilmeden önce bilinmesi gerekir; dil değişince pencere yeniden yüklenir. */
export const lang = await invoke<Lang>("get_lang");
document.documentElement.lang = lang;

/** Türkçe metni seçili dile çevirir. `{0}` sıradaki değerle dolar. */
export function t(text: Text, ...values: (string | number)[]): string {
  const out: string = lang === "tr" ? text : EN[text];
  return values.length ? out.replace(/\{(\d)\}/g, (_, i) => String(values[i])) : out;
}
