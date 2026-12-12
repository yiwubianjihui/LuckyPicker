# ================================================================
# 幸运摇人器 Android APK 构建脚本（无需 Gradle）
#
# ⚠ assets 时效：android/assets/* 由 `python tools/sync_web.py` 从 web/ 刷新，
#   禁止对陈旧 assets 构建——历史上出过「版本号是新的、页面还是旧的」的包。
#   本脚本打包前强制跑一次 `sync_web.py --check`，不一致直接停（EXIT=1）。
# ⚠ 版本号单一真源：android/AndroidManifest.xml 的 versionCode/versionName。
#   本脚本只读 manifest 再传给 aapt2 link，不在这里写死任何版本字面量。
#   发版只改 manifest。
# ⚠ 签名密钥固定：android/debug.keystore（别名 lucky）。已发布 APK 的证书
#   SHA-256 = 567aab905cbab158706c95d8e405ac62309feb68c8579a66d204173444cfb649，
#   换密钥 = 存量设备无法覆盖安装。keystore 缺失时脚本报错退出，绝不自动造新密钥。
# ⚠ 本文件含中文：必须保持 UTF-8 带 BOM + CRLF，PowerShell 5.1 才不会把中文读成乱码。
# ================================================================
param(
  [string]$OutputDirectory = 'out',
  [string]$KeystorePath = 'debug.keystore'
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$repo = Split-Path -Parent $root
$KS_ALIAS = 'lucky'

$SDK = Join-Path $root 'sdk'
$BT  = Join-Path $SDK 'build-tools\34.0.0'
$PLATFORM = 'sdk\platforms\android-34\android.jar'
# Android SDK 的部分 Windows 工具不能读取包含中文的绝对路径。
$OUT = $OutputDirectory
if ([IO.Path]::IsPathRooted($OUT) -or $OUT -notmatch '^out(?:[-_][A-Za-z0-9]+)*$') {
  throw '构建目录须使用 android 目录下的 out 或 out-名称。'
}
if (-not (Test-Path -LiteralPath $KeystorePath -PathType Leaf)) {
  throw "未找到原签名 keystore：$KeystorePath。请提供与已发布 APK 相同的密钥，以保留覆盖升级能力。"
}

# ---- JDK 自动探测（避免写死版本号导致 javac/jar 静默失败）----
function Find-JdkBin {
  if ($env:JAVA_HOME) {
    $p = Join-Path $env:JAVA_HOME 'bin\javac.exe'
    if (Test-Path $p) { return (Join-Path $env:JAVA_HOME 'bin') }
  }
  $cmd = Get-Command javac.exe -ErrorAction SilentlyContinue
  if ($cmd) { return (Split-Path -Parent $cmd.Source) }
  $dirs = @(
    'C:\Program Files\Microsoft',
    'C:\Program Files\Java',
    'C:\Program Files\Eclipse Adoptium',
    'C:\Program Files\Android\Android Studio\jbr'
  )
  foreach ($d in $dirs) {
    if (-not (Test-Path $d)) { continue }
    $found = Get-ChildItem -Path $d -Directory -Filter 'jdk*' -ErrorAction SilentlyContinue |
      Sort-Object Name -Descending
    foreach ($c in $found) {
      $p = Join-Path $c.FullName 'bin\javac.exe'
      if (Test-Path $p) { return (Join-Path $c.FullName 'bin') }
    }
  }
  return $null
}

$JAVA = Find-JdkBin
if (-not $JAVA) { Write-Error '未找到 JDK（javac）。请设置 JAVA_HOME 或安装 JDK 17+。'; exit 1 }
$env:JAVA_HOME = Split-Path -Parent $JAVA
Write-Host ('==> JDK: ' + $JAVA)

# ---- 版本号：只从 manifest 读 ----
$manifestPath = Join-Path $root 'AndroidManifest.xml'
if (-not (Test-Path $manifestPath)) { Write-Error ("缺少 " + $manifestPath); exit 1 }
$manifest = Get-Content -Raw -Encoding UTF8 $manifestPath
$mCode = [regex]::Match($manifest, 'android:versionCode="(\d+)"')
$mName = [regex]::Match($manifest, 'android:versionName="([^"]+)"')
if (-not $mCode.Success) { Write-Error 'AndroidManifest.xml 里没有 android:versionCode'; exit 1 }
if (-not $mName.Success) { Write-Error 'AndroidManifest.xml 里没有 android:versionName'; exit 1 }
$versionCode = $mCode.Groups[1].Value
$versionName = $mName.Groups[1].Value
Write-Host ('==> 版本（单一真源 AndroidManifest.xml）: versionCode=' + $versionCode + ' versionName=' + $versionName)

# ---- assets 时效门禁 ----
$sync = Join-Path $repo 'tools\sync_web.py'
$py = $null
foreach ($cand in @('python', 'py', 'python3')) {
  $g = Get-Command $cand -ErrorAction SilentlyContinue
  if ($g) { $py = $g.Source; break }
}
if ($py) {
  & $py $sync --check
  if ($LASTEXITCODE -ne 0) {
    Write-Error ('android/assets 与 web/ 不一致。先执行：python tools/sync_web.py')
    exit 1
  }
  Write-Host '   assets 与 web/ 一致（sync_web.py --check 通过）'
} else {
  throw '未找到 Python，无法验证 Android assets 是否与 Web 源码一致。'
}

New-Item -ItemType Directory -Force -Path $OUT | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $OUT 'res') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $OUT 'classes') | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $OUT 'dex') | Out-Null

Write-Host '==> aapt2 compile resources'
& (Join-Path $BT 'aapt2.exe') compile --dir res -o (Join-Path $OUT 'res\res.zip')
if ($LASTEXITCODE -ne 0) { Write-Error 'aapt2 compile 失败'; exit $LASTEXITCODE }

Write-Host '==> aapt2 link (base apk)'
& (Join-Path $BT 'aapt2.exe') link -o (Join-Path $OUT 'base.apk') --manifest AndroidManifest.xml -I $PLATFORM (Join-Path $OUT 'res\res.zip') --min-sdk-version 24 --target-sdk-version 34 --version-code $versionCode --version-name $versionName
if ($LASTEXITCODE -ne 0) { Write-Error 'aapt2 link 失败'; exit $LASTEXITCODE }

Write-Host '==> javac Android 壳源码'
# 清掉旧 class，避免 javac 失败时沿用陈旧产物
if (Test-Path (Join-Path $OUT 'classes')) { Remove-Item (Join-Path $OUT 'classes') -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $OUT 'classes') | Out-Null
$sources = @(Get-ChildItem 'src\com\luckypicker\app' -File -Filter '*.java' | ForEach-Object { 'src\com\luckypicker\app\' + $_.Name })
& (Join-Path $JAVA 'javac.exe') -encoding UTF-8 --release 8 -classpath $PLATFORM -d (Join-Path $OUT 'classes') $sources
if ($LASTEXITCODE -ne 0) { Write-Error 'javac 编译失败'; exit $LASTEXITCODE }
$classCount = (Get-ChildItem (Join-Path $OUT 'classes') -Recurse -Filter '*.class').Count
Write-Host ('   编译产出 class: ' + $classCount)
if ($classCount -lt $sources.Count) { Write-Error 'class 数量异常'; exit 1 }

Write-Host '==> d8 dex'
if (Test-Path (Join-Path $OUT 'dex')) { Remove-Item (Join-Path $OUT 'dex') -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $OUT 'dex') | Out-Null
& (Join-Path $BT 'd8.bat') --release --lib $PLATFORM --output (Join-Path $OUT 'dex') (Get-ChildItem (Join-Path $OUT 'classes') -Recurse -Filter '*.class' | ForEach-Object { $_.FullName })
if ($LASTEXITCODE -ne 0) { Write-Error 'd8 转换失败'; exit $LASTEXITCODE }
if (-not (Test-Path (Join-Path $OUT 'dex\classes.dex'))) { Write-Error '未生成 classes.dex'; exit 1 }

Write-Host '==> add dex + assets into apk (aapt add)'
Push-Location (Join-Path $OUT 'dex')
& (Join-Path $BT 'aapt.exe') add '..\base.apk' 'classes.dex' | Out-Null
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error 'aapt add classes.dex 失败'; exit 1 }
Pop-Location
Push-Location $root
# 显式核对必备 assets，再把 assets/ 目录里的全部文件打进去（新增文件不会再被漏掉，
# 尤其是 reading-data.js：漏打会让网页端读音表为空，本地静默降级且很难发现）
$required = @('app.js', 'index.html', 'pako.min.js', 'reading-data.js')
$absent = @()
foreach ($r in $required) { if (-not (Test-Path (Join-Path $root ('assets\' + $r)))) { $absent += $r } }
if ($absent.Count -gt 0) { Pop-Location; Write-Error ('assets 缺少必备文件: ' + ($absent -join ', ')); exit 1 }
$assetArgs = @(Get-ChildItem (Join-Path $root 'assets') -File | Sort-Object Name | ForEach-Object { 'assets/' + $_.Name })
Write-Host ('   打包 assets: ' + ($assetArgs -join ' '))
& (Join-Path $BT 'aapt.exe') add (Join-Path $OUT 'base.apk') $assetArgs | Out-Null
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error 'aapt add assets 失败'; exit 1 }
Pop-Location
Write-Host '   dex 与 assets 已打包（内容由 tools/verify_apk.py 复核）'

Write-Host '==> zipalign'
& (Join-Path $BT 'zipalign.exe') -f 4 (Join-Path $OUT 'base.apk') (Join-Path $OUT 'aligned.apk')
if ($LASTEXITCODE -ne 0) { Write-Error 'zipalign 失败'; exit $LASTEXITCODE }

Write-Host '==> apksigner sign'
& (Join-Path $BT 'apksigner.bat') sign --ks $KeystorePath --ks-key-alias $KS_ALIAS --ks-pass pass:android --key-pass pass:android --out (Join-Path $OUT 'LuckyPicker.apk') (Join-Path $OUT 'aligned.apk')
if ($LASTEXITCODE -ne 0) { Write-Error 'apksigner 签名失败'; exit $LASTEXITCODE }

Write-Host '==> verify'
& (Join-Path $BT 'apksigner.bat') verify --print-certs (Join-Path $OUT 'LuckyPicker.apk')
if ($LASTEXITCODE -ne 0) { Write-Error 'apksigner verify 失败'; exit $LASTEXITCODE }
$badging = & (Join-Path $BT 'aapt.exe') dump badging (Join-Path $OUT 'LuckyPicker.apk')
if ($LASTEXITCODE -ne 0) { throw 'aapt dump badging 失败' }
$badging | Select-Object -First 8
Get-Item (Join-Path $OUT 'LuckyPicker.apk') | Select-Object FullName,Length | Format-List
Write-Host ('BUILD OK  versionCode=' + $versionCode + ' versionName=' + $versionName)
