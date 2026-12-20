# Builds a signed, directly installable aarch64 Android APK into dist-android\Rust-SillyTavern-arm64.apk
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

. (Join-Path $PSScriptRoot 'use-android.ps1')

Write-Host "1/3 Building frontend production bundle..." -ForegroundColor Cyan
pnpm --dir frontend build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "2/3 Compiling Android aarch64 Release APK (CARGO_BUILD_JOBS=$env:CARGO_BUILD_JOBS)..." -ForegroundColor Cyan
& (Join-Path $ProjectRoot 'frontend\node_modules\.bin\tauri.cmd') android build --apk --target aarch64
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$apkSourceDir = Join-Path $ProjectRoot 'src-tauri\gen\android\app\build\outputs\apk'
$apk = Get-ChildItem -Path $apkSourceDir -Recurse -Filter '*.apk' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1

if (-not $apk) {
    throw "No .apk artifact found under $apkSourceDir"
}

$distDir = Join-Path $ProjectRoot 'dist-android'
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$targetApk = Join-Path $distDir 'Rust-SillyTavern-arm64.apk'
Copy-Item -LiteralPath $apk.FullName -Destination $targetApk -Force

Write-Host "3/3 Exported installable Android APK:" -ForegroundColor Green
Get-Item $targetApk | Select-Object FullName, @{N='MB';E={[math]::Round($_.Length/1MB,2)}}, LastWriteTime
