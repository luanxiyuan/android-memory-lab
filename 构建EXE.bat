@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul || (echo 需要 Node.js 20 或以上。请先安装 Node.js LTS。 & pause & exit /b 1)
node scripts\build-exe.mjs
if errorlevel 1 (echo 构建失败。) else (echo 完成，安装包位于 dist 目录。)
pause
