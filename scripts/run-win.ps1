# Build frontend and launch the Windows Tauri 2 desktop app using the project-local Rust toolchain:
#   .\scripts\run-win.ps1
param(
    [switch]$Release,
    [switch]$SkipFrontendBuild
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    . .\scripts\use-rust.ps1

    if (-not $SkipFrontendBuild) {
        Write-Host "Building frontend..." -ForegroundColor Cyan
        pnpm --dir frontend build
    }

    if ($Release) {
        cargo run --release -p rust-sillytavern
    } else {
        cargo run -p rust-sillytavern
    }
} finally {
    Pop-Location
}
