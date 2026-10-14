# Windows 一体机部署指南

对应技术说明书 §11(部署/现场工程):导览一体机(i5 + RTX 3050 级)+ 75–98 寸 4K 竖屏场景。
PoC/云AI 型配置:单机运行边缘服务 + Chrome Kiosk 渲染端,协议与正式"标准边缘型"完全一致。

## 1. 环境要求

| 项 | 要求 | 说明 |
|---|---|---|
| 操作系统 | Windows 10/11 64 位 | 关闭自动睡眠与自动更新重启(设置→电源;组策略延迟更新) |
| Node.js | 20 LTS 及以上 | https://nodejs.org 官网安装包,勾选加入 PATH |
| 浏览器 | Google Chrome | 语音识别(Web Speech API)依赖;Edge 不保证中文识别可用 |
| 显卡 | 独显(RTX 3050 级)优先 | 集显亦可跑,60fps 目标下建议独显;驱动装最新 Game Ready |
| 网络 | 可选 | 无网可用(离线降级链);配 `DASHSCOPE_API_KEY` 需外网 |
| 音频 | 扬声器 + 麦克风 | 正式点位换 4/8 麦阵 + 硬件 AEC(§11.2),PoC 用普通麦克风 + 按住说话规避回声 |

## 2. 安装与启动

```bat
:: ① 复制整个 RT3Dhuman-C 目录到一体机,如 D:\rt3dhuman
:: ② 双击运行(首次,需要联网装依赖)
scripts\windows\install.cmd
:: ③ 一键启动整机(边缘服务 → 健康就绪 → Kiosk 大屏 → 看门狗)
scripts\windows\start-all.cmd
```

单进程架构:边缘服务(:8080)同时托管渲染端构建产物,Kiosk 只需指向 `http://localhost:8080`。

启用云端 LLM(可选):编辑 `scripts\windows\start-edge.cmd`,取消注释并填入
`set DASHSCOPE_API_KEY=sk-xxx`。不配置时自动走"FAQ 快道 + 实体直连 + 检索直答"离线链路。

## 3. 开机自启与自愈(§11.2 终端自启动与自愈)

1. **开机自启**:`Win+R` → `shell:startup` → 放入 `start-all.cmd` 的快捷方式。
2. **看门狗**:`watchdog.ps1` 每 10s 探测 `/api/health`,连续 3 次失败按服务粒度重启边缘进程(非整机盲重),Kiosk 端 WS 断线自动重连并显示降级横幅、恢复自动消除。
3. **竖屏**:显示设置→方向"纵向";Kiosk 界面自适应竖屏比例。
4. **每日开馆自检**(建议馆方 SOP):开机后确认 ① 大屏出现"待机"态与 AI 标识;② 点"观众进入交互区"能迎宾;③ 说/输入"几点闭馆"能秒答;④ `http://localhost:8080/api/health` 返回 ok。

## 4. 验收口径(与 §13 SLO 对齐)

- 首音延迟:界面右上角实时显示"首音 N ms"(asr.final→声卡首播);`/api/metrics` 看 P50/P95/P99
- 打断:播报中说"等等"或点"⏹",停声应 ≤300ms,字幕未播句划线作废
- 渲染:任务管理器 GPU 占用平稳,画面 60fps 无掉帧(4K 竖屏下如掉帧,先降 Chrome 到 1080p 缩放)
- 断网演练:拔网线 → 橙色降级横幅出现,触屏问答照常;插回 → 横幅消失

## 5. 常见问题

| 现象 | 处理 |
|---|---|
| 语音识别无反应 | 必须用 Chrome;确认系统麦克风权限开启;`--use-fake-ui-for-media-stream` 已在 Kiosk 参数中自动授权 |
| 无声音但字幕口型正常 | 属"哑剧降级"(本地 TTS 不可用),检查 Windows 中文语音包:设置→时间和语言→语音→添加中文语音 |
| 8080 被占用 | `start-edge.cmd` 里改 `set PORT=8081`,并同步改 kiosk 地址与 watchdog 探测地址 |
| Kiosk 黑屏 | 先浏览器手动开 `http://localhost:8080` 排查;确认 install.cmd 的构建步骤成功(存在 `apps/web-client/dist`) |

## 6. 升级到正式配置的路径

本机验证通过后,按说明书三配置模型演进:标准边缘型(工业工作站,渲染/AI GPU 隔离)时,
渲染端按 G2 决策门切 Unity/UE5 原生客户端(同一 WS 协议),ASR/TTS 换 FunASR/CosyVoice 服务,
麦阵 + DSP + 毫米波存在检测接入后,"现场模拟"按钮由真实传感器事件替代(`presence.changed` 同名协议)。
