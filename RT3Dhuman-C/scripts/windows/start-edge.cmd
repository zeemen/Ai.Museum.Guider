@echo off
rem 边缘服务(会话网关/编排/检索/TTS/口型),生产模式同时托管渲染端静态资源
chcp 65001 >nul
cd /d "%~dp0..\.."
set PORT=8080
rem 可选:set DASHSCOPE_API_KEY=sk-xxx  启用云端 LLM(不设置则走离线检索直答)
call pnpm --filter @rt3d/edge start
