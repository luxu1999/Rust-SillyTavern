# Sync local Git repository (commits + clean working tree) to Google Drive remote.
# Only Git-tracked files are synced (.toolchain/, target/, node_modules/, 测试/ are excluded).
param(
    [string]$Branch = "main"
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    $remoteUrl = (git remote get-url gdrive).Trim()
    if ($remoteUrl -and (Test-Path -LiteralPath $remoteUrl)) {
        # Keep the one-way Google Drive mirror working tree clean (e.g. after .gitattributes / CRLF changes).
        git -C $remoteUrl reset --hard HEAD | Out-Null
    }

    git push gdrive $Branch
    if ($LASTEXITCODE -ne 0) {
        throw "git push gdrive $Branch failed with exit code $LASTEXITCODE"
    }
    Write-Host "Synced branch '$Branch' to Google Drive (gdrive remote)." -ForegroundColor Green
} finally {
    Pop-Location
}
