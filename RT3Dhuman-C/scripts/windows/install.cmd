@echo off
rem ============================================
rem  展馆数字人 · Windows 一体机安装脚本
rem  前置:已安装 Node.js 20+ (https://nodejs.org)
rem ============================================
chcp 65001 >nul
cd /d "%~dp0..\.."

where node >nul 2>nul || (
  echo [错误] 未找到 Node.js,请先安装 Node.js 20 LTS 或更高版本
  pause & exit /b 1
)

echo [1/3] 启用 pnpm...
call corepack enable
call corepack prepare pnpm@10 --activate

echo [2/3] 安装依赖...
call pnpm install || (echo [错误] 依赖安装失败 & pause & exit /b 1)

echo [3/3] 构建渲染终端...
call pnpm --filter @rt3d/web-client build || (echo [错误] 构建失败 & pause & exit /b 1)

echo.
echo ✅ 安装完成。运行 start-all.cmd 启动整机(边缘服务 + 大屏 Kiosk + 看门狗)。
pause
