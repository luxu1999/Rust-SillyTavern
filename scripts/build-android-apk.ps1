<#
.SYNOPSIS
  Builds signed, directly installable aarch64 Android APKs into dist-android\:
    - Clean edition:     dist-android\Rust-SillyTavern-arm64.apk
    - Preloaded edition: dist-android\Rust-SillyTavern-arm64-preloaded.apk (optional, via -PreloadFrom or -BuildBoth)

.NOTES
  When building the preloaded edition, `secrets.json`, `backups/`, `logs/`, and any `.git` folders are
  strictly excluded, and the SQLite database is WAL-checkpointed on a temporary copy so the source
  Windows AppData directory is never modified.
#>
param(
    [string]$PreloadFrom = '',
    [switch]$BuildBoth,
    [switch]$SkipFrontendBuild,
    [string]$Version = '',
    [switch]$BumpPatch
)

$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

if (-not [string]::IsNullOrWhiteSpace($Version)) {
    & (Join-Path $PSScriptRoot 'bump-version.ps1') -Version $Version
} elseif ($BumpPatch) {
    & (Join-Path $PSScriptRoot 'bump-version.ps1') -Patch
} else {
    & (Join-Path $PSScriptRoot 'bump-version.ps1') -SyncOnly
}

. (Join-Path $PSScriptRoot 'use-android.ps1')

$AssetsDir = Join-Path $ProjectRoot 'src-tauri\gen\android\app\src\main\assets'
$PreloadZipPath = Join-Path $AssetsDir 'preload.zip'
$ApkSourceDir = Join-Path $ProjectRoot 'src-tauri\gen\android\app\build\outputs\apk'
$DistDir = Join-Path $ProjectRoot 'dist-android'
New-Item -ItemType Directory -Force -Path $DistDir | Out-Null

function Build-PreloadZip([string]$SourceDataDir, [string]$OutZip) {
    if (-not (Test-Path $SourceDataDir)) {
        throw "Preload source directory not found: $SourceDataDir"
    }
    Write-Host "Packing sanitized preload bundle from $SourceDataDir (excluding secrets.json / backups / logs)..." -ForegroundColor Yellow

    $pyScript = @'
import os, sys, shutil, sqlite3, tempfile, zipfile, json

src_dir = sys.argv[1]
out_zip = sys.argv[2]

os.makedirs(os.path.dirname(out_zip), exist_ok=True)
if os.path.exists(out_zip):
    os.remove(out_zip)

tmp_dir = tempfile.mkdtemp(prefix="rst_preload_stage_")
try:
    # 1. Copy & checkpoint SQLite DB cleanly into a single self-contained file (no WAL/SHM needed)
    src_db = os.path.join(src_dir, "rust-sillytavern.db")
    staged_db = os.path.join(tmp_dir, "rust-sillytavern.db")
    if os.path.isfile(src_db):
        shutil.copy2(src_db, staged_db)
        for suf in ("-wal", "-shm"):
            p = src_db + suf
            if os.path.isfile(p):
                shutil.copy2(p, staged_db + suf)
        conn = sqlite3.connect(staged_db)
        try:
            # Strip any accidental api_key settings keys as defense-in-depth
            conn.execute("DELETE FROM settings WHERE LOWER(key) LIKE '%api_key%' OR LOWER(key) LIKE '%secret%'")
            conn.commit()
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            conn.execute("PRAGMA journal_mode=DELETE")
            conn.execute("VACUUM")
            conn.commit()
        finally:
            conn.close()
        for suf in ("-wal", "-shm"):
            p = staged_db + suf
            if os.path.exists(p):
                os.remove(p)

    # 2. Build preload.zip with DB + third-party extensions + visual assets
    include_dirs = [
        os.path.join("extensions", "third-party"),
        "avatars",
        "thumbnails",
        "backgrounds",
        "sprites",
        "gallery",
    ]
    exclude_names = {"secrets.json", ".git", "node_modules", ".DS_Store", "Thumbs.db"}

    file_count = 0
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        if os.path.isfile(staged_db):
            zf.write(staged_db, "rust-sillytavern.db")
            file_count += 1

        for rel_root in include_dirs:
            abs_root = os.path.join(src_dir, rel_root)
            if not os.path.isdir(abs_root):
                continue
            for dirpath, dirnames, filenames in os.walk(abs_root):
                dirnames[:] = [d for d in dirnames if d not in exclude_names]
                for fname in filenames:
                    if fname.lower() in {n.lower() for n in exclude_names}:
                        continue
                    if fname.lower().endswith((".db-wal", ".db-shm")):
                        continue
                    full_path = os.path.join(dirpath, fname)
                    arc_name = os.path.relpath(full_path, src_dir).replace("\\", "/")
                    zf.write(full_path, arc_name)
                    file_count += 1

    size_mb = os.path.getsize(out_zip) / (1024 * 1024)
    print(f"PRELOAD_ZIP_READY files={file_count} size_mb={size_mb:.2f}")
finally:
    shutil.rmtree(tmp_dir, ignore_errors=True)
'@
    $pyScript | python - $SourceDataDir $OutZip
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to generate preload.zip"
    }
}

function Find-LatestBuiltApk() {
    $apk = Get-ChildItem -Path $ApkSourceDir -Recurse -Filter '*.apk' |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
    if (-not $apk) {
        throw "No .apk artifact found under $ApkSourceDir"
    }
    return $apk
}

function Verify-ApkVersion([string]$ApkPath) {
    if (-not $env:ANDROID_HOME) { return }
    $aapt2 = Get-ChildItem -Path (Join-Path $env:ANDROID_HOME 'build-tools') -Recurse -Filter 'aapt2.exe' -ErrorAction SilentlyContinue |
        Sort-Object FullName -Descending |
        Select-Object -First 1
    if (-not $aapt2) { return }
    $badging = & $aapt2.FullName dump badging $ApkPath 2>$null | Select-Object -First 1
    if ($badging) {
        Write-Host "  APK Manifest -> $badging" -ForegroundColor DarkCyan
    }
}

try {
    if (-not $SkipFrontendBuild) {
        Write-Host "1/4 Building frontend production bundle..." -ForegroundColor Cyan
        pnpm --dir frontend build
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    $doClean = $BuildBoth -or [string]::IsNullOrWhiteSpace($PreloadFrom)
    $doPreloaded = $BuildBoth -or (-not [string]::IsNullOrWhiteSpace($PreloadFrom))

    if ($BuildBoth -and [string]::IsNullOrWhiteSpace($PreloadFrom)) {
        $PreloadFrom = Join-Path $env:APPDATA 'com.rustsillytavern.app'
    }

    if ($doClean) {
        if (Test-Path $PreloadZipPath) { Remove-Item $PreloadZipPath -Force }
        Write-Host "2/4 Compiling CLEAN Android aarch64 Release APK (CARGO_BUILD_JOBS=$env:CARGO_BUILD_JOBS)..." -ForegroundColor Cyan
        & (Join-Path $ProjectRoot 'frontend\node_modules\.bin\tauri.cmd') android build --apk --target aarch64
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        $cleanApk = Find-LatestBuiltApk
        $targetClean = Join-Path $DistDir 'Rust-SillyTavern-arm64.apk'
        Copy-Item -LiteralPath $cleanApk.FullName -Destination $targetClean -Force
        Write-Host "Exported CLEAN Android APK: $targetClean" -ForegroundColor Green
    }

    if ($doPreloaded) {
        Build-PreloadZip -SourceDataDir $PreloadFrom -OutZip $PreloadZipPath
        Write-Host "3/4 Packaging PRELOADED Android aarch64 Release APK..." -ForegroundColor Cyan
        & (Join-Path $ProjectRoot 'frontend\node_modules\.bin\tauri.cmd') android build --apk --target aarch64
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

        $preloadedApk = Find-LatestBuiltApk
        $targetPreloaded = Join-Path $DistDir 'Rust-SillyTavern-arm64-preloaded.apk'
        Copy-Item -LiteralPath $preloadedApk.FullName -Destination $targetPreloaded -Force
        Write-Host "Exported PRELOADED Android APK: $targetPreloaded" -ForegroundColor Green
    }

    Write-Host "4/4 Final Android APK artifacts:" -ForegroundColor Green
    $apks = Get-ChildItem $DistDir -Filter '*.apk'
    $apks | Select-Object FullName, @{N='MB';E={[math]::Round($_.Length/1MB,2)}}, LastWriteTime | Format-Table -AutoSize
    foreach ($apk in $apks) {
        Verify-ApkVersion -ApkPath $apk.FullName
    }
} finally {
    # Always delete transient preload.zip from Android assets so user data never lingers in repo
    if (Test-Path $PreloadZipPath) {
        Remove-Item $PreloadZipPath -Force -ErrorAction SilentlyContinue
    }
}
