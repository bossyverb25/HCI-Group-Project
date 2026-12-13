@echo off
REM Double-clickable launcher for whisper.cpp Vulkan GPU server (large-v3-turbo) + Qwen2.5:7b
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup_whispercpp_windows.ps1"
pause
