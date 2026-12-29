@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" 2>nul
if errorlevel 1 (
 echo Pasang Node.js 24 LTS atau lebih baru dari https://nodejs.org/ lalu buka lagi instal.bat
 pause
 exit /b 1
)
call npm install --no-fund --no-audit
if errorlevel 1 goto gagal
call node_modules\.bin\playwright.cmd install chromium
if errorlevel 1 goto gagal
echo Berhasil. Masukkan PDF ke folder input, lalu buka cek-pdf.bat atau simulasi.bat.
pause
exit /b 0
:gagal
echo Instalasi gagal. Periksa koneksi dan pesan di atas.
pause
exit /b 1
