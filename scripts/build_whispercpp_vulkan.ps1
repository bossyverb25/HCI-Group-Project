# ==============================================================================
# Build whisper.cpp with Vulkan GPU Support for AMD Radeon RX 9070 XT (Windows)
# ==============================================================================
# Run in PowerShell from the repository root:
#   .\scripts\build_whispercpp_vulkan.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -Path $RepoRoot

function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
}

Write-Host "=== [1/4] Checking CMake, Vulkan SDK, and C++ Build Tools ===" -ForegroundColor Cyan

if (-not (Get-Command cmake -ErrorAction SilentlyContinue)) {
    Write-Host "Installing CMake via winget..." -ForegroundColor Yellow
    winget install -e --id Kitware.CMake --accept-source-agreements --accept-package-agreements
    Refresh-Path
}
$CmakeExe = (Get-Command cmake -ErrorAction SilentlyContinue).Source
if (-not $CmakeExe -and (Test-Path "C:\Program Files\CMake\bin\cmake.exe")) {
    $CmakeExe = "C:\Program Files\CMake\bin\cmake.exe"
}
if (-not $CmakeExe) {
    Write-Error "CMake installed, but not in PATH yet. Please close & reopen PowerShell and re-run .\scripts\build_whispercpp_vulkan.ps1"
}

if (-not $env:VULKAN_SDK -and -not (Test-Path "C:\VulkanSDK")) {
    Write-Host "Installing LunarG Vulkan SDK via winget..." -ForegroundColor Yellow
    winget install -e --id KhronosGroup.VulkanSDK --accept-source-agreements --accept-package-agreements
    Refresh-Path
}
if (-not $env:VULKAN_SDK -and (Test-Path "C:\VulkanSDK")) {
    $LatestSdk = Get-ChildItem -Path "C:\VulkanSDK" -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if ($LatestSdk) {
        $env:VULKAN_SDK = $LatestSdk.FullName
    }
}
if (-not $env:VULKAN_SDK) {
    Write-Error "Vulkan SDK not found. Please install from https://vulkan.lunarg.com/sdk/home#windows then re-run this script."
}
Write-Host "Using Vulkan SDK: $env:VULKAN_SDK" -ForegroundColor Green

$VsWhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$HasVs = $false
if (Test-Path $VsWhere) {
    $VsPath = & $VsWhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if ($VsPath) { $HasVs = $true }
}
if (-not $HasVs) {
    Write-Host "Installing Visual Studio 2022 C++ Build Tools via winget (this may take a few minutes)..." -ForegroundColor Yellow
    winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended" --accept-source-agreements --accept-package-agreements
}

Write-Host ""
Write-Host "=== [2/4] Cloning whisper.cpp ===" -ForegroundColor Cyan
$SrcDir = Join-Path $RepoRoot "whispercpp\src"
if (-not (Test-Path $SrcDir)) {
    git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git $SrcDir
} else {
    Write-Host "whisper.cpp source already cloned at $SrcDir" -ForegroundColor Green
}

Write-Host ""
Write-Host "=== [3/4] Configuring & Building whisper-server with Vulkan (-DGGML_VULKAN=1) ===" -ForegroundColor Cyan
Push-Location $SrcDir
& $CmakeExe -B build -DGGML_VULKAN=1 -DCMAKE_BUILD_TYPE=Release
& $CmakeExe --build build --config Release --target whisper-server -j
Pop-Location

Write-Host ""
Write-Host "=== [4/4] Installing Vulkan binaries into .\whispercpp\Release ===" -ForegroundColor Cyan
$OutDir = Join-Path $RepoRoot "whispercpp\Release"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Copy-Item -Path (Join-Path $SrcDir "build\bin\Release\*") -Destination $OutDir -Force

Write-Host ""
Write-Host "SUCCESS! Vulkan-accelerated whisper-server.exe (with ggml-vulkan.dll) is ready!" -ForegroundColor Green
Write-Host "Double-click scripts\start_whispercpp.bat to launch it on your AMD RX 9070 XT!" -ForegroundColor Yellow
