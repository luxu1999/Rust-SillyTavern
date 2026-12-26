# Build a standard Windows NSIS Setup Installer (`dist-win/Rust-SillyTavern-Setup.exe`)
# with the entire React frontend embedded inside the app binary.
param(
    [string]$Version = '',
    [switch]$BumpPatch
)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    if (-not [string]::IsNullOrWhiteSpace($Version)) {
        & (Join-Path $PSScriptRoot 'bump-version.ps1') -Version $Version
    } elseif ($BumpPatch) {
        & (Join-Path $PSScriptRoot 'bump-version.ps1') -Patch
    } else {
        & (Join-Path $PSScriptRoot 'bump-version.ps1') -SyncOnly
    }

    . .\scripts\use-rust.ps1

    Write-Host "1/2 Building frontend & Windows NSIS Installer (tauri build --bundles nsis)..." -ForegroundColor Cyan
    $tauriBin = Join-Path $ProjectRoot 'frontend\node_modules\.bin\tauri.cmd'
    & $tauriBin build --bundles nsis
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "2/2 Exporting NSIS Setup installer to dist-win\Rust-SillyTavern-Setup.exe..." -ForegroundColor Cyan
    $nsisDir = Join-Path $ProjectRoot 'target\release\bundle\nsis'
    $setupFile = Get-ChildItem -LiteralPath $nsisDir -Filter '*-setup.exe' |
        Sort-Object LastWriteTimeUtc -Descending |
        Select-Object -First 1
    if (-not $setupFile) {
        throw "NSIS installer (*-setup.exe) not found in $nsisDir"
    }

    $outDir = Join-Path $ProjectRoot 'dist-win'
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null

    # Remove legacy portable exe so dist-win cleanly publishes the standard NSIS setup wizard
    $legacyPortable = Join-Path $outDir 'Rust-SillyTavern.exe'
    if (Test-Path -LiteralPath $legacyPortable) {
        Remove-Item -LiteralPath $legacyPortable -Force
    }

    $destPath = Join-Path $outDir 'Rust-SillyTavern-Setup.exe'
    Copy-Item -LiteralPath $setupFile.FullName -Destination $destPath -Force

    Get-Item -LiteralPath $destPath | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize
} finally {
    Pop-Location
}
