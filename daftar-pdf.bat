@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if not exist node_modules\playwright (
 echo Jalankan instal.bat terlebih dahulu.
 pause
 exit /b 1
)
node main.cjs --list-pdf "%~1"
pause
