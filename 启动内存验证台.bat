@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo 需要 Node.js 20 或以上。请先安装 Node.js LTS。 & pause & exit /b 1)
node scripts\launch.mjs
if errorlevel 1 pause
