# Activates project-local Rust toolchain + local Android SDK/NDK/JDK21 for M5 builds.
$ErrorActionPreference = 'Stop'

$ProjectRoot = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'use-rust.ps1')

# Cap parallel rustc jobs to keep desktop cool and responsive on high-core CPUs
if (-not $env:CARGO_BUILD_JOBS) {
    $env:CARGO_BUILD_JOBS = '12'
}

$JdkCandidates = @(
    @(
        $env:JAVA_HOME,
        'D:\StudioS\Android Studio\jbr',
        'C:\Program Files\Android\Android Studio\jbr'
    ) | Where-Object { $_ -and (Test-Path (Join-Path $_ 'bin\java.exe')) }
)

if ($JdkCandidates.Count -gt 0) {
    $env:JAVA_HOME = $JdkCandidates[0]
}

$SdkCandidates = @(
    @(
        $env:ANDROID_HOME,
        $env:ANDROID_SDK_ROOT,
        'D:\StudioS\SDK',
        (Join-Path $env:LOCALAPPDATA 'Android\Sdk')
    ) | Where-Object { $_ -and (Test-Path $_) }
)

if ($SdkCandidates.Count -gt 0) {
    $env:ANDROID_HOME = $SdkCandidates[0]
    $env:ANDROID_SDK_ROOT = $SdkCandidates[0]
}

if ($env:ANDROID_HOME -and (Test-Path (Join-Path $env:ANDROID_HOME 'ndk'))) {
    $latestNdk = Get-ChildItem (Join-Path $env:ANDROID_HOME 'ndk') -Directory |
        Sort-Object Name -Descending |
        Select-Object -First 1
    if ($latestNdk) {
        $env:NDK_HOME = $latestNdk.FullName
        $env:ANDROID_NDK_HOME = $latestNdk.FullName
    }
}

$extraPath = @(
    $(if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin' }),
    $(if ($env:ANDROID_HOME) { Join-Path $env:ANDROID_HOME 'platform-tools' }),
    $(if ($env:ANDROID_HOME) { Join-Path $env:ANDROID_HOME 'cmdline-tools\latest\bin' })
) | Where-Object { $_ -and (Test-Path $_) }

if ($extraPath.Count -gt 0) {
    $env:PATH = ($extraPath -join ';') + ';' + $env:PATH
}

Write-Host "Activated Android build environment:" -ForegroundColor Cyan
Write-Host "  JAVA_HOME        = $env:JAVA_HOME"
Write-Host "  ANDROID_HOME     = $env:ANDROID_HOME"
Write-Host "  NDK_HOME         = $env:NDK_HOME"
Write-Host "  CARGO_BUILD_JOBS = $env:CARGO_BUILD_JOBS"
