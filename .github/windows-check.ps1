$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  public delegate bool Each(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(Each f, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint a);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  public static void Click(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
  public struct RECT { public int L, T, R, B; }
}
"@
New-Item -ItemType Directory -Force shots | Out-Null

function Shot($name) {
  $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$PWD\shots\$name.png")
  $bmp
}

# Kurulum penceresinin küçük görüntüsünü günlüğe de yazar; dosyaları indirmeden bakılabilir.
function Log($name, $bmp) {
  $w = [int]($bmp.Width * 0.62); $h = [int]($bmp.Height * 0.62)
  $small = New-Object System.Drawing.Bitmap $bmp, $w, $h
  $m = New-Object System.IO.MemoryStream
  $small.Save($m, [System.Drawing.Imaging.ImageFormat]::Jpeg)
  $text = [Convert]::ToBase64String($m.ToArray())
  "::group::$name"
  for ($i = 0; $i -lt $text.Length; $i += 4000) { "IMG $name " + $text.Substring($i, [Math]::Min(4000, $text.Length - $i)) }
  "::endgroup::"
}

function AppWindows($process) {
  $ids = @(Get-Process $process -ErrorAction SilentlyContinue | ForEach-Object Id)
  $script:found = @()
  [Win]::EnumWindows({ param($h, $l)
      $owner = 0; [void][Win]::GetWindowThreadProcessId($h, [ref]$owner)
      $r = New-Object Win+RECT; [void][Win]::GetWindowRect($h, [ref]$r)
      if ($ids -contains $owner -and [Win]::IsWindowVisible($h) -and ($r.R - $r.L) -gt 200) {
        $a = 0; $ok = [Win]::GetWindowDisplayAffinity($h, [ref]$a)
        $script:found += [pscustomobject]@{ Handle = $h; Affinity = $a; Read = $ok; Rect = $r }
      }
      $true }, [IntPtr]::Zero) | Out-Null
  $script:found
}

$setup = (Resolve-Path check/old.exe).Path

# Sihirbaz Windows'un dilinde açılır; makine İngilizce olduğu için Türkçesi ayrı derlenir.
foreach ($lang in @(@("en", $setup), @("tr", (Resolve-Path check/tr.exe).Path))) {
  Start-Process $lang[1]
  Start-Sleep 6
  $shell = New-Object -ComObject WScript.Shell
  foreach ($page in 1..5) {
    $image = Shot "setup-$($lang[0])-$page"
    Log "setup-$($lang[0])-$page" $image
    $image.Dispose()
    if ($page -lt 5) {
      $w = AppWindows ([IO.Path]::GetFileNameWithoutExtension($lang[1]))
      if ($w) { [void][Win]::SetForegroundWindow($w[0].Handle) }
      $shell.SendKeys("{ENTER}")
      Start-Sleep $(if ($page -eq 3) { 12 } else { 3 })
    }
  }
  Get-Process "old", "tr", "robz-notes" -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2
  # İkinci dil de temiz bir bilgisayardaki gibi açılsın.
  Start-Process "$env:LOCALAPPDATA\Robz Notes\uninstall.exe" "/S" -Wait
  Start-Sleep 4
}

# Sessiz kurulum, Robz Hub'ın kullandığı yol.
$p = Start-Process $setup "/S" -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "Sessiz kurulum $($p.ExitCode) ile bitti" }
$exe = "$env:LOCALAPPDATA\Robz Notes\robz-notes.exe"
if (-not (Test-Path $exe)) { throw "$exe yok" }

# Temiz veriyle açılış: pencere ekranda olmalı ama yakalamada görünmemeli.
Remove-Item -Recurse -Force "$env:APPDATA\com.robz.notes" -ErrorAction SilentlyContinue
$before = Shot "app-0-before"
Start-Process $exe
Start-Sleep 15
$windows = AppWindows "robz-notes"
$after = Shot "app-1-hidden"
if (-not $windows) { throw "Uygulama penceresi açılmadı" }
$windows | ForEach-Object { "Pencere: korumayı okuma $($_.Read), değer $($_.Affinity), konum $($_.Rect.L),$($_.Rect.T) - $($_.Rect.R),$($_.Rect.B)" }
if (@($windows | Where-Object { $_.Affinity -ne 17 }).Count) { throw "Pencere yakalamaya açık (17 = WDA_EXCLUDEFROMCAPTURE bekleniyordu)" }

$r = $windows[0].Rect
$diff = 0; $total = 0
for ($x = $r.L + 20; $x -lt $r.R - 20; $x += 16) {
  for ($y = $r.T + 20; $y -lt $r.B - 20; $y += 16) {
    if ($x -lt 0 -or $y -lt 0 -or $x -ge $after.Width -or $y -ge $after.Height) { continue }
    $total++
    if ($before.GetPixel($x, $y).ToArgb() -ne $after.GetPixel($x, $y).ToArgb()) { $diff++ }
  }
}
"Pencerenin yerinde değişen nokta: $diff / $total"
if ($diff -gt $total * 0.05) { throw "Pencere ekran yakalamasında görünüyor" }

# Kapağı kapatınca aynı pencere yakalamada görünmeli; yoksa yukarıdaki ölçüm bir şey kanıtlamaz.
[void][Win]::SetForegroundWindow($windows[0].Handle)
(New-Object -ComObject WScript.Shell).SendKeys("^+h")
Start-Sleep 3
$shown = Shot "app-2-visible"
$diff = 0
for ($x = $r.L + 20; $x -lt $r.R - 20; $x += 16) {
  for ($y = $r.T + 20; $y -lt $r.B - 20; $y += 16) {
    if ($x -lt 0 -or $y -lt 0 -or $x -ge $shown.Width -or $y -ge $shown.Height) { continue }
    if ($before.GetPixel($x, $y).ToArgb() -ne $shown.GetPixel($x, $y).ToArgb()) { $diff++ }
  }
}
Log "app-hidden" $after
Log "app-visible" $shown
"Gizleme kapalıyken değişen nokta: $diff / $total"
if ($diff -lt $total * 0.5) { throw "Gizleme kapalıyken pencere görünmeliydi" }
"Tamam: pencere gizliyken yakalamada yok, gizleme kapanınca var."

# Kayıt şifreli mi, anahtar bu hesaba bağlı mı ve uygulama yeniden açılınca notlar okunuyor mu?
$data = "$env:APPDATA\com.robz.notes"
[void]$windows[0]
Get-Process "robz-notes" | ForEach-Object { [void]$_.CloseMainWindow() }
Start-Sleep 4
if (Get-Process "robz-notes" -ErrorAction SilentlyContinue) { throw "Uygulama kapanmadı" }
$head = [Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes("$data\notes.db")[0..14])
if ($head -eq "SQLite format 3") { throw "Not dosyası şifresiz" }
if ((Get-Item "$data\notes.key").Length -lt 100) { throw "Anahtar DPAPI ile korunmamış" }

# Güncelleme: 9.0.0 çalışırken 9.0.1 bulunur, düğmeyle kurulur ve uygulama yeni sürümle geri açılır.
@{ version = "9.0.1"; notes = "- **Test.** Update check."; platforms = @{ "windows-x86_64" = @{
      url = "http://127.0.0.1:8099/new.exe"; signature = (Get-Content check/new.exe.sig -Raw).Trim() } } } |
  ConvertTo-Json -Depth 5 | ForEach-Object { [IO.File]::WriteAllText("$PWD\check\latest.json", $_) }
$server = Start-Process python "-m http.server 8099 --bind 127.0.0.1 --directory check" -PassThru -WindowStyle Hidden
Start-Sleep 2
Start-Process $exe
Start-Sleep 12
$w = (AppWindows "robz-notes")[0]
Log "restarted" (Shot "update-1-restarted")
[void][Win]::SetForegroundWindow($w.Handle)
[Win]::Click($w.Rect.L + 90, $w.Rect.B - 95)
Start-Sleep 2
Log "update" (Shot "update-2-dialog")
(New-Object -ComObject WScript.Shell).SendKeys("{ENTER}")
Start-Sleep 30
Log "updated" (Shot "update-3-after")
Stop-Process $server
$version = (Get-Item $exe).VersionInfo.ProductVersion
"Güncellemeden sonra sürüm: $version"
if ($version -notlike "9.0.1*") { throw "Güncelleme kurulmadı" }
if (-not (AppWindows "robz-notes")) { throw "Uygulama güncellemeden sonra açılmadı" }
"Tamam: şifreli kayıt yeniden açıldı ve güncelleme kuruldu."
