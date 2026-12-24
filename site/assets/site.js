// Yayın karşılaştırması, örtülü metin denemesi ve son sürümün dosyaları. GitHub dışında hiçbir yere bağlanmaz.
(() => {
  const demo = document.querySelector(".demo");
  const scene = demo.querySelector(".scene");
  const range = scene.querySelector("input");
  const cut = () => scene.style.setProperty("--cut", `${range.value}%`);
  range.addEventListener("input", cut);
  cut();
  const mode = () => {
    demo.dataset.mode = demo.querySelector("input[name=mode]:checked").value;
    // Sayfa kipinde yayındaki yazı çizginin altında kalmasın
    const max = matchMedia("(max-width: 700px)").matches ? 20 : 56;
    if (demo.dataset.mode === "page" && range.value > max) {
      range.value = max;
      cut();
    }
  };
  demo.addEventListener("change", (e) => e.target.name === "mode" && mode());
  mode();

  for (const cover of document.querySelectorAll("[data-copy]")) {
    const hint = cover.nextElementSibling;
    const idle = hint.textContent;
    let timer;
    cover.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(cover.dataset.copy);
      } catch {
        return;
      }
      hint.textContent = cover.dataset.done;
      clearTimeout(timer);
      timer = setTimeout(() => (hint.textContent = idle), 2000);
    });
  }

  fetch("https://api.github.com/repos/kutsalkiremitci/robz-notes/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((release) => {
      document.querySelector("[data-version]").textContent = release.tag_name;
      const size = new Intl.NumberFormat(document.documentElement.lang, { maximumFractionDigits: 1 });
      for (const a of document.querySelectorAll("[data-file]")) {
        const file = release.assets.find((x) => x.name === a.dataset.file);
        const label = a.querySelector(".size");
        a.href = file ? file.browser_download_url : release.html_url;
        a.closest("li")?.classList.toggle("missing", !file);
        if (label) label.textContent = file ? `${size.format(file.size / 1048576)} MB` : label.dataset.missing;
      }
    })
    .catch(() => {});
})();
