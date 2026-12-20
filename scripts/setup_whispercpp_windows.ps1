# ==============================================================================
# Invisible Interpreter — Local whisper.cpp (Vulkan GPU) + Qwen2.5:7b Setup
# ==============================================================================
# Run in PowerShell from the repository root:
#   .\scripts\setup_whispercpp_windows.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -Path $RepoRoot

$WhisperDir = Join-Path $RepoRoot "whispercpp"
$ModelsDir = Join-Path $WhisperDir "models"
$ModelFile = Join-Path $ModelsDir "ggml-large-v3-turbo-q5_0.bin"

New-Item -ItemType Directory -Force -Path $ModelsDir | Out-Null

# 1. Download latest whisper.cpp Windows x64 release if whisper-server.exe is missing
$ServerExe = Get-ChildItem -Path $WhisperDir -Filter "whisper-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $ServerExe) {
    Write-Host "=== [1/3] Searching recent whisper.cpp releases for Windows x64 binaries ===" -ForegroundColor Cyan
    $Releases = Invoke-RestMethod -Uri "https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=15" -Headers @{ "User-Agent" = "InvisibleInterpreter" }
    $Asset = $null
    foreach ($Rel in $Releases) {
        $Asset = $Rel.assets | Where-Object { $_.name -match "vulkan" -and $_.name -match "(x64|win64)" -and $_.name -match "\.zip$" } | Select-Object -First 1
        if ($Asset) { break }
    }
    if (-not $Asset) {
        foreach ($Rel in $Releases) {
            $Asset = $Rel.assets | Where-Object { $_.name -match "(bin-x64|win-x64|win64)" -and $_.name -notmatch "cublas|cuda" -and $_.name -match "\.zip$" } | Select-Object -First 1
            if ($Asset) { break }
        }
    }
    if (-not $Asset) {
        Write-Error "Could not find a Windows x64 zip asset in the last 15 whisper.cpp releases."
    }
    $ZipPath = Join-Path $WhisperDir $Asset.name
    Write-Host "Downloading $($Asset.name)..."
    Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $ZipPath
    Expand-Archive -Path $ZipPath -DestinationPath $WhisperDir -Force
    Remove-Item -Force $ZipPath
    $ServerExe = Get-ChildItem -Path $WhisperDir -Filter "whisper-server.exe" -Recurse | Select-Object -First 1
}

Write-Host "Using whisper-server: $($ServerExe.FullName)" -ForegroundColor Green

# 2. Download ggml-large-v3-turbo-q5_0.bin (~574 MB)
if (-not (Test-Path $ModelFile)) {
    Write-Host "=== [2/3] Downloading Whisper large-v3-turbo (q5_0, ~574 MB) ===" -ForegroundColor Cyan
    $ModelUrl = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin"
    Invoke-WebRequest -Uri $ModelUrl -OutFile $ModelFile
} else {
    Write-Host "Model already downloaded: $ModelFile" -ForegroundColor Green
}

# 3. Pull qwen2.5:7b in Ollama
Write-Host "=== [3/3] Pulling qwen2.5:7b in Ollama ===" -ForegroundColor Cyan
$OllamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $OllamaExe -and (Test-Path "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe")) {
    $OllamaExe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
}
if ($OllamaExe) {
    & $OllamaExe pull qwen2.5:7b
} else {
    Write-Warning "Ollama not found in PATH. Run 'ollama pull qwen2.5:7b' manually."
}

Write-Host ""
Write-Host "=== Starting whisper.cpp Vulkan GPU server on http://127.0.0.1:8080 ===" -ForegroundColor Green
Write-Host "Keep this window open and run 'python app.py' (or scripts\start_windows.bat) in another window!" -ForegroundColor Yellow
& $ServerExe.FullName -m $ModelFile --host 127.0.0.1 --port 8080
