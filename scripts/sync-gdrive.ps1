# Sync local Git repository (commits + clean working tree) to Google Drive remote.
# Only Git-tracked files are synced (.toolchain/, target/, node_modules/ are excluded).
param(
    [string]$Branch = "main"
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    git push gdrive $Branch
    Write-Host "Synced branch '$Branch' to Google Drive (gdrive remote)." -ForegroundColor Green
} finally {
    Pop-Location
}
