# Dot-source this script to activate the project-local Rust toolchain in the current PowerShell session:
#   . .\scripts\use-rust.ps1

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ToolchainRoot = Join-Path $ProjectRoot '.toolchain'

$env:RUSTUP_HOME = Join-Path $ToolchainRoot 'rustup'
$env:CARGO_HOME = Join-Path $ToolchainRoot 'cargo'

$CargoBin = Join-Path $env:CARGO_HOME 'bin'
if (-not ($env:PATH -split ';' | Where-Object { $_ -ieq $CargoBin })) {
    $env:PATH = "$CargoBin;$env:PATH"
}

Write-Host "Activated project-local Rust toolchain:" -ForegroundColor Green
Write-Host "  RUSTUP_HOME = $env:RUSTUP_HOME"
Write-Host "  CARGO_HOME  = $env:CARGO_HOME"
& "$CargoBin\rustc.exe" --version
& "$CargoBin\cargo.exe" --version
