import { Copy } from "lucide";
import { IS_PANE, api, type VaultState } from "./api";
import { dialog, fail, h, icon, toast } from "./dom";
import { t } from "./i18n";

const MIN = 8;

const passwordField = (label: string, kind: "current-password" | "new-password" = "current-password") =>
  h("input", { type: "password", class: "field big", placeholder: label, "aria-label": label, autocomplete: kind, spellcheck: "false" });

/** Parola ya da kod ekrandayken pencere, sayfa bazlı gizlemede bile yayından çıkar. */
async function guarded<T>(run: () => Promise<T>, settle: () => Promise<void>): Promise<T> {
  // Panel zaten hep gizlidir.
  if (IS_PANE) return run();
  await api.guardShield(true);
  try {
    return await run();
  } finally {
    await api.guardShield(false);
    await settle();
  }
}

/** Alanları olan bir soru kutusu. `submit` hata verirse kutu açık kalır; vazgeçilirse `null` döner. */
function ask<T>(title: string, detail: string[], fields: HTMLInputElement[], action: string, submit: () => Promise<T>) {
  return new Promise<T | null>((resolve) => {
    let result: T | null = null;
    const error = h("p", { class: "warn", role: "alert", hidden: true });
    const go = h("button", { type: "submit", class: "btn primary" }, action);
    const dlg = dialog(
      h("form", { class: "ask", onsubmit: async (e: Event) => {
        e.preventDefault();
        go.disabled = true;
        error.hidden = true;
        try {
          result = await submit();
          dlg.close();
        } catch (e) {
          error.textContent = e instanceof Error ? e.message : String(e);
          error.hidden = false;
          fields[0].select();
        } finally {
          go.disabled = false;
        }
      } },
        h("h2", {}, title), ...detail.map((d) => h("p", {}, d)), ...fields, error,
        h("div", { class: "actions" }, h("button", { type: "button", class: "btn", onclick: () => dlg.close() }, t("Vazgeç")), go)),
      title,
    );
    dlg.addEventListener("close", () => resolve(result));
    fields[0].focus();
  });
}

function newPassword(a: HTMLInputElement, b: HTMLInputElement) {
  if ([...a.value].length < MIN) throw new Error(t("Parola en az 8 karakter olmalı."));
  if (a.value !== b.value) throw new Error(t("Parolalar aynı değil."));
  return a.value;
}

/** Kodlar yalnızca burada görünür; kullanıcı sakladığını onaylamadan kutu kapanmaz. */
function showCodes(codes: string[]) {
  return new Promise<void>((resolve) => {
    const kept = h("input", { type: "checkbox" });
    const done = h("button", { type: "button", class: "btn primary", disabled: true, onclick: () => dlg.close() }, t("Bitti"));
    kept.addEventListener("change", () => (done.disabled = !kept.checked));
    const dlg = dialog(
      h("div", { class: "ask" },
        h("h2", {}, t("Kurtarma kodların")),
        h("p", {}, t("Parolanı unutursan kilitli sayfaları bu kodlardan biriyle açarsın. Her kod bir kez çalışır ve bir daha gösterilmez.")),
        h("p", {}, t("Kodları telefonuna ya da kâğıda yaz. Bu bilgisayarda saklama.")),
        h("ol", { class: "codes" }, ...codes.map((c) => h("li", {}, h("code", {}, c)))),
        h("button", { type: "button", class: "btn", onclick: () => api.copySecret(codes.join("\n")).then(() => toast(t("Kodlar kopyalandı")), fail) }, icon(Copy, 16), t("Kodları kopyala")),
        h("label", { class: "keep" }, kept, t("Kodları başka bir yere kaydettim. Parolam ve kodlarım kaybolursa kilitli sayfaların geri gelmeyeceğini biliyorum.")),
        h("div", { class: "actions" }, done)),
      t("Kurtarma kodların"),
    );
    dlg.addEventListener("cancel", (e) => done.disabled && e.preventDefault());
    dlg.addEventListener("pointerdown", (e) => e.target === dlg && done.disabled && e.stopImmediatePropagation(), true);
    dlg.addEventListener("close", () => resolve());
  });
}

export function vaultFlows(settle: () => Promise<void>) {
  const create = () =>
    guarded(async () => {
      const [a, b] = [passwordField(t("Yeni parola"), "new-password"), passwordField(t("Yeni parola, bir daha"), "new-password")];
      const codes = await ask(
        t("Kilit parolası oluştur"),
        [t("Bütün kilitli sayfaların bu parolayla açılır. Parolan hiçbir yere kaydedilmez, onu yalnızca sen bilirsin.")],
        [a, b],
        t("Devam et"),
        async () => api.vaultCreate(newPassword(a, b)),
      );
      if (codes) await showCodes(codes);
      return !!codes;
    }, settle);

  const changePassword = (state: VaultState) =>
    guarded(async () => {
      const old = passwordField(t("Şimdiki parola"));
      const [a, b] = [passwordField(t("Yeni parola"), "new-password"), passwordField(t("Yeni parola, bir daha"), "new-password")];
      const ok = await ask(
        state.recovered ? t("Yeni parola seç") : t("Parolayı değiştir"),
        [state.recovered ? t("Kurtarma koduyla açtın, o kod artık çalışmaz. Eski parolanın yerine yenisini seç.") : t("Kilitli sayfaların ve kurtarma kodların olduğu gibi kalır.")],
        state.recovered ? [a, b] : [old, a, b],
        t("Parolayı değiştir"),
        async () => {
          await api.vaultPassword(old.value, newPassword(a, b));
          return true;
        },
      );
      if (ok) toast(t("Parola değişti"));
      return !!ok;
    }, settle);

  const unlock = () =>
    guarded(async () => {
      const secret = passwordField(t("Parola"));
      const state = await ask(t("Kilit parolanı gir"), [t("Bütün kilitli sayfalar aynı parolayı kullanır."), t("Parolanı unuttuysan kurtarma kodlarından birini yaz.")], [secret], t("Devam et"), () => api.vaultUnlock(secret.value));
      return state;
    }, settle);

  /** Kasa kurulu ve açık değilse kullanıcıya sorar; vazgeçilirse `false`. */
  const ensure = async () => {
    const state = await api.vaultState();
    if (state.unlocked) return true;
    if (!state.exists) return create();
    const opened = await unlock();
    if (opened?.recovered) await changePassword(opened);
    return !!opened?.unlocked;
  };

  return {
    create,
    ensure,
    change: async () => (await ensure()) && changePassword(await api.vaultState()),
    renewCodes: async () => {
      if (!(await ensure())) return false;
      return guarded(async () => {
        const password = passwordField(t("Parola"));
        const codes = await ask(t("Kurtarma kodlarını yenile"), [t("Eski kodların hiçbiri artık çalışmaz.")], [password], t("Kodları yenile"), () => api.vaultCodes(password.value));
        if (codes) await showCodes(codes);
        return !!codes;
      }, settle);
    },
    /** Kilitli sayfanın yerinde duran form. */
    form: (title: string, opened: () => void) => {
      const secret = passwordField(t("Parola ya da kurtarma kodu"));
      const error = h("p", { class: "warn", role: "alert", hidden: true });
      const go = h("button", { type: "submit", class: "btn primary" }, t("Kilidi aç"));
      return h("form", { class: "lock-form", onsubmit: async (e: Event) => {
        e.preventDefault();
        go.disabled = true;
        try {
          const state = await api.vaultUnlock(secret.value);
          secret.value = "";
          if (state.recovered) await changePassword(state);
          opened();
        } catch (e) {
          error.textContent = String(e);
          error.hidden = false;
          secret.select();
        } finally {
          go.disabled = false;
        }
      } }, h("h1", {}, title), h("p", {}, t("Bu sayfa kilitli.")), secret, go, error);
    },
  };
}
