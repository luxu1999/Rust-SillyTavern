# Sync local Git repository (commits + clean working tree) and release binaries (dist-android/, dist-win/)
# to Google Drive mirror. Binaries remain gitignored so public GitHub stays clean while Google Drive
# always has ready-to-download .apk and .exe builds for mobile/PC.
param(
    [string]$Branch = "main",
    [switch]$SkipDist
)

$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    $remoteUrl = (git remote get-url gdrive).Trim()
    if ($remoteUrl -and (Test-Path -LiteralPath $remoteUrl)) {
        git -C $remoteUrl config core.autocrlf false
        git -C $remoteUrl config receive.denyCurrentBranch ignore
    }

    git push gdrive $Branch
    if ($LASTEXITCODE -ne 0) {
        throw "git push gdrive $Branch failed with exit code $LASTEXITCODE"
    }

    if ($remoteUrl -and (Test-Path -LiteralPath $remoteUrl)) {
        git -C $remoteUrl reset --hard "refs/heads/$Branch" | Out-Null
        git -C $remoteUrl clean -fd | Out-Null

        if (-not $SkipDist) {
            foreach ($dirName in @('dist-android', 'dist-win')) {
                $srcDir = Join-Path $ProjectRoot $dirName
                if (-not (Test-Path -LiteralPath $srcDir)) { continue }
                $dstDir = Join-Path $remoteUrl $dirName
                New-Item -ItemType Directory -Force -Path $dstDir | Out-Null

                # Mirror files cleanly so stale artifacts don't accumulate
                $srcFiles = Get-ChildItem -LiteralPath $srcDir -File
                $srcNames = @($srcFiles | ForEach-Object { $_.Name })
                Get-ChildItem -LiteralPath $dstDir -File -ErrorAction SilentlyContinue | Where-Object {
                    $srcNames -notcontains $_.Name
                } | Remove-Item -Force -ErrorAction SilentlyContinue

                foreach ($f in $srcFiles) {
                    Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $dstDir $f.Name) -Force
                }
            }

            # If local dist-win\Rust-SillyTavern.exe was locked by a running window, push newer target\release exe to Drive
            $releaseExe = Join-Path $ProjectRoot 'target\release\rust-sillytavern.exe'
            $driveWinDir = Join-Path $remoteUrl 'dist-win'
            $driveExe = Join-Path $driveWinDir 'Rust-SillyTavern.exe'
            if (Test-Path -LiteralPath $releaseExe) {
                New-Item -ItemType Directory -Force -Path $driveWinDir | Out-Null
                $shouldUpdate = (-not (Test-Path -LiteralPath $driveExe)) -or
                    ((Get-Item -LiteralPath $releaseExe).LastWriteTimeUtc -gt (Get-Item -LiteralPath $driveExe).LastWriteTimeUtc)
                if ($shouldUpdate) {
                    Copy-Item -LiteralPath $releaseExe -Destination $driveExe -Force
                }
            }
            Write-Host "Synced dist-android/ and dist-win/ binaries to Google Drive." -ForegroundColor Cyan
        }
    }

    Write-Host "Synced branch '$Branch' to Google Drive (gdrive remote)." -ForegroundColor Green
} finally {
    Pop-Location
}
