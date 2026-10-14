@echo off
rem 大屏 Kiosk:Chrome 全屏无边框,免点击授权麦克风/自动播放
rem (--use-fake-ui-for-media-stream 自动同意麦克风权限,展馆无人值守必需)
chcp 65001 >nul
set CHROME="C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% set CHROME="C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist %CHROME% (
  echo [错误] 未找到 Chrome,请安装 Google Chrome(语音识别依赖)
  pause & exit /b 1
)

start "" %CHROME% ^
  --kiosk ^
  --autoplay-policy=no-user-gesture-required ^
  --use-fake-ui-for-media-stream ^
  --noerrdialogs ^
  --disable-infobars ^
  --disable-session-crashed-bubble ^
  --disable-features=Translate ^
  --user-data-dir=%TEMP%\rt3d-kiosk ^
  http://localhost:8080
