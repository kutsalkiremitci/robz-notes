// Ekran görüntülerindeki örnek notlar. Hepsi uydurmadır. İngilizce görüntüler için EN sözlüğüyle çevrilir.
const t = (text, ...marks) => ({ type: "text", text, ...(marks.length ? { marks: marks.map((m) => (typeof m === "string" ? { type: m } : m)) } : {}) });
const p = (...content) => ({ type: "paragraph", content });
const h = (level, text) => ({ type: "heading", attrs: { level }, content: [t(text)] });
const secret = (text) => t(text, "secret");
const ink = (text, color) => t(text, { type: "ink", attrs: { color } });
const link = (text, href) => t(text, { type: "link", attrs: { href } });
const task = (text, checked = false) => ({ type: "taskItem", attrs: { checked }, content: [p(t(text))] });
const tasks = (...content) => ({ type: "taskList", content });
const li = (...c) => ({ type: "listItem", content: [p(...c)] });
const ul = (...content) => ({ type: "bulletList", content });
const doc = (...content) => ({ type: "doc", content });

const MIN = 60_000, DAY = 86_400_000;

const categories = [
  { id: "oyun", name: "Oyun", color: "red" },
  { id: "yayin", name: "Yayın", color: "purple" },
  { id: "is", name: "İş", color: "blue" },
  { id: "ev", name: "Ev", color: "#3fbf9b" },
];

function notes(now) {
  const n = (id, title, snippet, category, ago, extra, body) => ({
    id, title, snippet, category, color: null, starred: false, pinned: false, hidden: false, quiet: false, locked: false, parent: null, position: 0,
    created: now - ago - 9 * DAY, updated: now - ago, trashed: null, ...extra, doc: body,
  });
  return [
    n("valorant", "Valorant hesapları", "Ana hesap robz ••••", "oyun", 4 * MIN, { pinned: true, starred: true, hidden: true, quiet: true, color: "red" },
      doc(
        h(2, "Ana hesap"),
        p(t("Kullanıcı adı", "bold"), t("  robz.ornek")),
        p(t("Şifre", "bold"), t("  "), secret("ornek-sifre-1")),
        h(2, "Yedek hesap"),
        p(t("Kullanıcı adı", "bold"), t("  robz.yedek")),
        p(t("Şifre", "bold"), t("  "), secret("baska-ornek-22")),
        p(ink("Turnuvadan önce iki hesabın da şifresini değiştir.", "red")),
        tasks(task("Ana hesapta iki adımlı doğrulama", true), task("Yedek hesapta iki adımlı doğrulama")),
      )),
    n("plan", "Cuma yayını", "Açılış 21.00, ilk oyun arkadaşlarla", "yayin", 38 * MIN, { pinned: true },
      doc(
        p(t("Açılış "), t("21.00", "bold"), t(", ilk oyun arkadaşlarla. Sohbet açık kalsın.")),
        h(2, "Yayından önce"),
        tasks(task("Mikrofon seviyesine bak", true), task("OBS sahnelerini kontrol et", true), task("Discord duyurusunu yaz"), task("Yayın başlığını güncelle")),
        h(2, "Konuşulacaklar"),
        ul(li(t("Yeni harita ve "), t("değişen silahlar", "italic")), li(t("Hafta sonu turnuvası, kayıt "), ink("cumartesi 18.00", "orange"), t(" son")), li(t("İzleyici soruları"))),
        p(link("Turnuva kuralları", "https://example.com"), t(" sitede, giriş bilgileri "), link("Valorant hesapları", "robz://note/valorant"), t(" sayfasında.")),
      )),
    n("harita", "Harita notları", "", "yayin", 50 * MIN, { parent: "plan", position: 1 }, doc(p(t("Yeni haritada iki yan yol var.")))),
    n("turnuva", "Turnuva", "", "yayin", 52 * MIN, { parent: "plan", position: 2 }, doc(p(t("Kayıt cumartesi 18.00'de bitiyor.")))),
    n("sorular", "İzleyici soruları", "", "yayin", 55 * MIN, { parent: "plan", position: 3 }, doc(p(t("Soruları burada topla.")))),
    n("bugun", "Bugün yapılacaklar", "Kargo, fatura, saat 16.00 görüşme", "is", 95 * MIN, { starred: true }, doc(p(t("Kargo, fatura, saat 16.00 görüşme.")))),
    n("fikir", "Uygulama fikirleri", "Alt sayfalar, daha çok renk", "is", DAY + 20 * MIN, { color: "blue" }, doc(p(t("Alt sayfalar, daha çok renk.")))),
    n("alisveris", "Alışveriş", "Kahve, süt, ampul", "ev", DAY + 200 * MIN, {}, doc(p(t("Kahve, süt, ampul.")))),
    n("gunluk", "Günlük", "", "ev", DAY + 300 * MIN, { locked: true }, null),
    n("sunucu", "Discord sunucusu kuralları", "Kısa ve anlaşılır olsun", "yayin", 3 * DAY, {}, doc(p(t("Kısa ve anlaşılır olsun.")))),
    n("film", "İzlenecekler", "Hafta sonu için üç film", null, 6 * DAY, { color: "green" }, doc(p(t("Hafta sonu için üç film.")))),
  ];
}

const EN = {
  "Oyun": "Games",
  "Yayın": "Stream",
  "İş": "Work",
  "Ev": "Home",
  "Valorant hesapları": "Valorant accounts",
  "Ana hesap robz ••••": "Main account robz ••••",
  "Ana hesap": "Main account",
  "Kullanıcı adı": "Username",
  "  robz.ornek": "  robz.sample",
  "Şifre": "Password",
  "ornek-sifre-1": "sample-pass-1",
  "Yedek hesap": "Second account",
  "  robz.yedek": "  robz.second",
  "baska-ornek-22": "other-sample-22",
  "Turnuvadan önce iki hesabın da şifresini değiştir.": "Change both passwords before the tournament.",
  "Ana hesapta iki adımlı doğrulama": "Two-step login on the main account",
  "Yedek hesapta iki adımlı doğrulama": "Two-step login on the second account",
  "Cuma yayını": "Friday stream",
  "Açılış 21.00, ilk oyun arkadaşlarla": "Live at 21:00, first game with friends",
  "Açılış ": "Live at ",
  "21.00": "21:00",
  ", ilk oyun arkadaşlarla. Sohbet açık kalsın.": ", first game with friends. Keep the chat open.",
  "Yayından önce": "Before going live",
  "Mikrofon seviyesine bak": "Check the microphone level",
  "OBS sahnelerini kontrol et": "Check the OBS scenes",
  "Discord duyurusunu yaz": "Write the Discord announcement",
  "Yayın başlığını güncelle": "Update the stream title",
  "Konuşulacaklar": "Things to talk about",
  "Yeni harita ve ": "The new map and ",
  "değişen silahlar": "weapon changes",
  "Hafta sonu turnuvası, kayıt ": "Weekend tournament, sign up by ",
  "cumartesi 18.00": "Saturday 18:00",
  " son": "",
  "İzleyici soruları": "Viewer questions",
  "Turnuva kuralları": "Tournament rules",
  " sitede, giriş bilgileri ": " are on the site, logins in ",
  " sayfasında.": ".",
  "Harita notları": "Map notes",
  "Yeni haritada iki yan yol var.": "The new map has two side routes.",
  "Turnuva": "Tournament",
  "Kayıt cumartesi 18.00'de bitiyor.": "Sign-up closes Saturday 18:00.",
  "Soruları burada topla.": "Collect the questions here.",
  "Bugün yapılacaklar": "To do today",
  "Kargo, fatura, saat 16.00 görüşme": "Parcel, invoice, call at 16:00",
  "Kargo, fatura, saat 16.00 görüşme.": "Parcel, invoice, call at 16:00.",
  "Uygulama fikirleri": "App ideas",
  "Alt sayfalar, daha çok renk": "Subpages, more colors",
  "Alt sayfalar, daha çok renk.": "Subpages, more colors.",
  "Alışveriş": "Shopping",
  "Kahve, süt, ampul": "Coffee, milk, light bulb",
  "Kahve, süt, ampul.": "Coffee, milk, light bulb.",
  "Günlük": "Diary",
  "Discord sunucusu kuralları": "Discord server rules",
  "Kısa ve anlaşılır olsun": "Keep it short and clear",
  "Kısa ve anlaşılır olsun.": "Keep it short and clear.",
  "İzlenecekler": "Watchlist",
  "Hafta sonu için üç film": "Three films for the weekend",
  "Hafta sonu için üç film.": "Three films for the weekend."
};

const translate = (v) =>
  typeof v === "string" ? (EN[v] ?? v)
  : Array.isArray(v) ? v.map(translate).filter((x) => x?.text !== "")
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, translate(x)]))
  : v;

export function demo(lang, now) {
  const data = { categories, notes: notes(now) };
  return lang === "en" ? translate(data) : data;
}
