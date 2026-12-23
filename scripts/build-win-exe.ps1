# Build a standalone portable Windows Release executable (`dist-win/Rust-SillyTavern.exe`)
# with the entire React frontend embedded inside the binary.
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

    Write-Host "1/3 Building frontend bundle..." -ForegroundColor Cyan
    pnpm --dir frontend build
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "2/3 Compiling Windows Release binary (rust-sillytavern.exe)..." -ForegroundColor Cyan
    cargo build --release -p rust-sillytavern
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "3/3 Exporting portable binary to dist-win\Rust-SillyTavern.exe..." -ForegroundColor Cyan
    $outDir = Join-Path $ProjectRoot 'dist-win'
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    Copy-Item -LiteralPath (Join-Path $ProjectRoot 'target\release\rust-sillytavern.exe') `
              -Destination (Join-Path $outDir 'Rust-SillyTavern.exe') -Force

    Get-Item (Join-Path $outDir 'Rust-SillyTavern.exe') | Select-Object FullName, Length, LastWriteTime | Format-Table -AutoSize
} finally {
    Pop-Location
}
