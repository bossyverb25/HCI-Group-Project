# ==============================================================================
# Invisible Interpreter — Windows Quick Start Script (PowerShell)
# ==============================================================================
# Run in PowerShell from the repository root:
#   .\scripts\start_windows.ps1
# ==============================================================================

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location -Path $RepoRoot

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Error ".venv not found. Please run .\scripts\setup_windows.ps1 (or scripts\setup_windows.bat) first."
}

$OllamaRunning = $false
try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:11434/api/tags" -UseBasicParsing -TimeoutSec 1 -ErrorAction Stop
    if ($resp.StatusCode -eq 200) { $OllamaRunning = $true }
} catch {}

if (-not $OllamaRunning) {
    $OllamaExe = (Get-Command ollama -ErrorAction SilentlyContinue).Source
    if (-not $OllamaExe -and (Test-Path "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe")) {
        $OllamaExe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
    }
    if ($OllamaExe) {
        Write-Host "Starting Ollama background server..." -ForegroundColor Cyan
        Start-Process -FilePath $OllamaExe -ArgumentList "serve" -WindowStyle Hidden
        Start-Sleep -Seconds 1
    }
}

Write-Host "Starting Invisible Interpreter on http://localhost:8000 ..." -ForegroundColor Green
& ".venv\Scripts\python.exe" app.py
