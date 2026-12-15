@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo    启动中… 服务就绪后会自动打开浏览器（最多等 20 秒，没开就手动访问）
echo    http://127.0.0.1:7788
echo    关闭本窗口即停止服务
echo   ==========================================
echo.
node server.js
pause
