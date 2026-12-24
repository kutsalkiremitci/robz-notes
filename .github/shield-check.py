"""Gizlemeyi gerçek Windows'ta, izleyicinin gördüğü pikseller üzerinden dener.

Kullanım: python .github/shield-check.py <kurulum.exe>
Sayfaya kırmızı bloklar yazılır, her durumda ekran üç yoldan yakalanır ve kırmızı nokta sayılır:
  gdi     BitBlt (eski yakalama)
  dxgi    Desktop Duplication (OBS ekran yakalama)
  wgc     Windows Graphics Capture (Discord ve OBS)
Desteklenmeyen yol "yok" yazar; en az gdi çalışmak zorundadır.
"""
import base64, ctypes, io, json, os, shutil, sqlite3, subprocess, sys, threading, time
from ctypes import wintypes
from pathlib import Path
from PIL import Image, ImageGrab

u = ctypes.windll.user32
u.SetProcessDPIAware()
DATA = Path(os.environ["APPDATA"]) / "com.robz.notes"
EXE = Path(os.environ["LOCALAPPDATA"]) / "Robz Notes" / "robz-notes.exe"


def windows():
    found = []

    def each(h, _):
        pid = wintypes.DWORD()
        u.GetWindowThreadProcessId(h, ctypes.byref(pid))
        r = wintypes.RECT()
        u.GetWindowRect(h, ctypes.byref(r))
        if pid.value == app.pid and u.IsWindowVisible(h) and r.right - r.left > 200:
            a = wintypes.DWORD()
            u.GetWindowDisplayAffinity(h, ctypes.byref(a))
            found.append((h, a.value, (r.left, r.top, r.right, r.bottom)))
        return True

    u.EnumWindows(ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)(each), 0)
    return found


def main_window():
    return max(windows(), key=lambda w: (w[2][2] - w[2][0]) * (w[2][3] - w[2][1]))[0]


def during(name, act):
    """İşlem sürerken art arda bakar: içerik bir anlığına bile görünmemeli."""
    worst, stop = [0], threading.Event()

    def watch():
        while not stop.is_set():
            worst[0] = max(worst[0], red(gdi()))

    t = threading.Thread(target=watch)
    t.start()
    act()
    stop.set()
    t.join()
    ok = worst[0] < LIMIT
    print(f"== {name} sırasında en çok kırmızı: {worst[0]} {'tamam' if ok else 'HATA'}", flush=True)
    if not ok:
        failed.append(f"{name} sırasında")


def panel():
    """Gizli sayfayı kullanıcı görebiliyor mu? İçeriği taşıyan korumalı pencere ekranda olmalı."""
    if len([w for w in windows() if w[1] == 17]) != 1:
        failed.append("panel ekranda değil")
        print("   panel ekranda değil: HATA")


def key(*codes):
    for c in codes:
        u.keybd_event(c, 0, 0, 0)
    for c in reversed(codes):
        u.keybd_event(c, 0, 2, 0)
    time.sleep(2.5)


def click(right, top):
    """Pencere içinin sağ üst köşesine göre tıklar."""
    r, p = wintypes.RECT(), wintypes.POINT()
    h = main_window()
    u.GetClientRect(h, ctypes.byref(r))
    u.ClientToScreen(h, ctypes.byref(p))
    u.SetCursorPos(p.x + r.right - right, p.y + top)
    u.mouse_event(2, 0, 0, 0, 0)
    u.mouse_event(4, 0, 0, 0, 0)
    time.sleep(2.5)


def gdi():
    return ImageGrab.grab()


def dxgi():
    import dxcam

    cam = dxcam.create(output_color="RGB")
    try:
        for _ in range(20):
            f = cam.grab()
            if f is not None:
                return Image.fromarray(f)
            u.mouse_event(1, 1, 0, 0, 0)
            time.sleep(0.1)
    finally:
        cam.release()


def wgc():
    from windows_capture import WindowsCapture

    out, done = [], threading.Event()
    cap = WindowsCapture(cursor_capture=False, draw_border=None, monitor_index=1)

    @cap.event
    def on_frame_arrived(frame, control):
        out.append(Image.fromarray(frame.frame_buffer[:, :, [2, 1, 0]].copy()))
        control.stop()
        done.set()

    @cap.event
    def on_closed():
        done.set()

    cap.start_free_threaded()
    done.wait(10)
    return out[0] if out else None


broken = {}
# Masaüstündeki simgelerde de kırmızı var; sayfanın blokları 46.000 noktadan fazladır.
LIMIT = 3000


def red(im):
    im = im.convert("RGB")
    return sum(n for n, (r, g, b) in im.getcolors(1 << 24) if r > 170 and g < 130 and b < 130)


def look(name, hidden):
    time.sleep(1)
    print(f"== {name}: içerik {'GİZLİ' if hidden else 'görünür'} olmalı", flush=True)
    for h, a, r in windows():
        print(f"   pencere {h} koruma={a} konum={r}")
    for how in (gdi, dxgi, wgc):
        if how.__name__ in broken:
            continue
        try:
            im = how()
            if im is None:
                raise RuntimeError("kare gelmedi")
        except Exception as e:
            broken[how.__name__] = str(e)
            print(f"   {how.__name__}: yok ({e})")
            continue
        n = red(im)
        ok = n < LIMIT if hidden else n > 5000
        print(f"   {how.__name__}: kırmızı {n} {'tamam' if ok else 'HATA'}", flush=True)
        if not ok:
            failed.append(f"{name} / {how.__name__}")
        if how is gdi:
            b = io.BytesIO()
            im.convert("RGB").resize((im.width * 6 // 10, im.height * 6 // 10)).save(b, "JPEG", quality=70)
            t = base64.b64encode(b.getvalue()).decode()
            print("::group::görüntü")
            for i in range(0, len(t), 4000):
                print(f"IMG {name.replace(' ', '-')} {t[i:i + 4000]}")
            print("::endgroup::", flush=True)


def start(settings, hidden=False):
    global app
    stop()
    shutil.rmtree(DATA, ignore_errors=True)
    DATA.mkdir(parents=True)
    block = {"type": "text", "text": "█" * 24, "marks": [{"type": "ink", "attrs": {"color": "red"}}]}
    doc = {"type": "doc", "content": [{"type": "paragraph", "content": [block]} for _ in range(8)]}
    plain = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "düz"}]}]}
    db = sqlite3.connect(DATA / "notes.db")
    db.executescript("""CREATE TABLE categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT, created INTEGER NOT NULL);
      CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', doc TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', search TEXT NOT NULL DEFAULT '',
        category TEXT REFERENCES categories(id) ON DELETE SET NULL, color TEXT, starred INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
        hidden INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL, trashed INTEGER);
      CREATE TABLE images (id TEXT PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL);
      CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO kv VALUES ('welcomed', '1');""")
    db.execute("INSERT INTO kv VALUES ('settings', ?)", [json.dumps({"checkUpdates": False, **settings})])
    now = int(time.time() * 1000)
    db.execute("INSERT INTO notes (id, title, doc, hidden, created, updated) VALUES ('a', 'Sir', ?, ?, ?, ?)", [json.dumps(doc), hidden, now, now])
    db.execute("INSERT INTO notes (id, title, doc, created, updated) VALUES ('b', 'Acik', ?, ?, ?)", [json.dumps(plain), now - 9, now - 9])
    db.commit()
    db.close()
    app = subprocess.Popen([str(EXE)])
    time.sleep(10)
    u.SetForegroundWindow(main_window())
    time.sleep(1)


def stop():
    subprocess.run(["taskkill", "/F", "/IM", "robz-notes.exe"], capture_output=True)
    time.sleep(1)


CTRL, SHIFT = 0x11, 0x10
failed = []
EYE = (84, 37)


def shutter():
    key(CTRL, SHIFT, ord("H"))


def minimize():
    h = main_window()
    u.ShowWindow(h, 6)
    time.sleep(1)
    u.ShowWindow(h, 9)
    time.sleep(2)


if __name__ == "__main__":
    subprocess.run([sys.argv[1], "/S"], check=True)

    start({"shield": False})
    look("pencere yayında", False)
    click(*EYE)
    look("sayfa gizlendi", True)
    panel()
    during("simge durumu", minimize)
    u.SetForegroundWindow(main_window())
    panel()
    during("taşıma", lambda: (u.MoveWindow(main_window(), 60, 20, 940, 700, True), time.sleep(1)))
    look("taşındı", True)
    during("tüm uygulamayı gizleme", shutter)
    look("tüm uygulama gizli", True)
    during("yalnızca sayfaya dönme", shutter)
    look("yine yalnızca sayfa gizli", True)
    panel()

    # 1.0.0'ın iki ayarıyla kaydedilmiş notlar.
    start({"shield": True, "scope": "page"}, hidden=True)
    look("eski ayar, gizli sayfayla açılış", True)
    panel()
    start({"shield": True, "scope": "page"})
    look("eski ayar, herkese açık sayfa", False)

    stop()
    during("açılış", lambda: start({"shield": True, "scope": "app"}))
    look("varsayılan", True)
    shutter()
    look("kapak açıldı", False)

    stop()
    if "gdi" in broken:
        failed.append("gdi çalışmadı")
    if failed:
        sys.exit("BAŞARISIZ:\n  " + "\n  ".join(failed))
    print("Tamam: gizli içerik hiçbir yakalamada görünmedi.")
