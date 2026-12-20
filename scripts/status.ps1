# Quick project progress & health snapshot:
#   .\scripts\status.ps1

$ErrorActionPreference = 'SilentlyContinue'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    Write-Host "=== Rust-SillyTavern Project Progress ===" -ForegroundColor Cyan

    # 1. Count checklist items in agent.md
    $agentText = Get-Content -LiteralPath (Join-Path $ProjectRoot 'agent.md') -Raw -Encoding UTF8
    $featDone = ([regex]::Matches($agentText, '(?m)^- \[x\] ')).Count
    $featWip  = ([regex]::Matches($agentText, '(?m)^- \[/\] ')).Count
    $featTodo = ([regex]::Matches($agentText, '(?m)^- \[ \] ')).Count
    $featTotal = $featDone + $featWip + $featTodo
    $featPct = if ($featTotal -gt 0) { [math]::Round(($featDone / $featTotal) * 100, 1) } else { 0 }
    Write-Host ("ST v1.19.1 Features (agent.md):  {0}/{1} done ({2}%), {3} in progress" -f $featDone, $featTotal, $featPct, $featWip)

    # 2. Count sprint tasks in PROGRESS.md
    $progLines = Get-Content -LiteralPath (Join-Path $ProjectRoot 'PROGRESS.md') -Encoding UTF8
    $taskLines = $progLines | Where-Object { $_ -match '^\| `(INIT|M[0-5])-\d+`' }
    $tDone = ($taskLines | Where-Object { $_ -match '\| ✅ \|' }).Count
    $tWip  = ($taskLines | Where-Object { $_ -match '\| 🔄 \|' }).Count
    $tBlk  = ($taskLines | Where-Object { $_ -match '\| ⛔ \|' }).Count
    $tTotal = ($taskLines).Count
    $tPct = if ($tTotal -gt 0) { [math]::Round(($tDone / $tTotal) * 100, 1) } else { 0 }
    Write-Host ("Roadmap Tasks (PROGRESS.md):     {0}/{1} done ({2}%), {3} active, {4} blocked" -f $tDone, $tTotal, $tPct, $tWip, $tBlk)

    # 3. Next pending task
    $nextTask = $taskLines | Where-Object { $_ -match '\| (🔄|⬜) \|' } | Select-Object -First 1
    if ($nextTask) {
        Write-Host "`nNext Task:" -ForegroundColor Yellow
        Write-Host "  $nextTask"
    }

    # 4. Git & GDrive sync state
    Write-Host "`nGit & Sync:" -ForegroundColor Cyan
    $branch = git rev-parse --abbrev-ref HEAD
    $head = git log -1 --oneline
    $dirty = (git status --porcelain).Count
    $ahead = git rev-list --count gdrive/main..HEAD 2>$null
    Write-Host "  Branch: $branch | Latest: $head"
    Write-Host "  Uncommitted changes: $dirty | Unsynced commits vs gdrive/main: $(if ($ahead) { $ahead } else { '0' })"
} finally {
    Pop-Location
}
