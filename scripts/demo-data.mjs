// Ekran görüntülerindeki örnek notlar. Hepsi uydurmadır.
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

export const categories = [
  { id: "oyun", name: "Oyun", color: "red" },
  { id: "yayin", name: "Yayın", color: "purple" },
  { id: "is", name: "İş", color: "blue" },
  { id: "ev", name: "Ev", color: "#3fbf9b" },
];

export function notes(now) {
  const n = (id, title, snippet, category, ago, extra, body) => ({
    id, title, snippet, category, color: null, starred: false, pinned: false, hidden: false, quiet: false, parent: null, position: 0,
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
    n("sunucu", "Discord sunucusu kuralları", "Kısa ve anlaşılır olsun", "yayin", 3 * DAY, {}, doc(p(t("Kısa ve anlaşılır olsun.")))),
    n("film", "İzlenecekler", "Hafta sonu için üç film", null, 6 * DAY, { color: "green" }, doc(p(t("Hafta sonu için üç film.")))),
  ];
}
