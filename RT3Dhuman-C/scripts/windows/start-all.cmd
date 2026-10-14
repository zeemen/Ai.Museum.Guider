@echo off
rem ============================================
rem  一键启动:边缘服务 → 等待就绪 → 大屏 Kiosk → 看门狗
rem  开机自启:把本文件快捷方式放入 shell:startup
rem ============================================
chcp 65001 >nul
cd /d "%~dp0"

echo [1/3] 启动边缘服务...
start "rt3d-edge" /min cmd /c start-edge.cmd

echo [2/3] 等待服务就绪...
set /a tries=0
:waitloop
timeout /t 2 /nobreak >nul
curl -s -o nul http://localhost:8080/api/health && goto ready
set /a tries+=1
if %tries% lss 30 goto waitloop
echo [错误] 边缘服务 60 秒内未就绪,请查看 rt3d-edge 窗口日志
pause & exit /b 1

:ready
echo [3/3] 启动大屏与看门狗...
call start-kiosk.cmd
start "rt3d-watchdog" /min powershell -ExecutionPolicy Bypass -File watchdog.ps1
echo ✅ 整机已启动。退出 Kiosk:Alt+F4;停止全部:关闭 rt3d-edge / rt3d-watchdog 窗口。
