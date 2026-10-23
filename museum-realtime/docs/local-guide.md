# 本机导览联调入口

2026-10-17。该入口把现有会话编排、审核目录、HTTP Agent 与浏览器宿主组装起来。文字输入模拟 ASR，TTS 仅模拟时序，没有真实麦克风采集或语音输出。浏览器只播放已审核的视频；本入口不生成、审批或替换素材，不自动启动 B 服务。

## 准备素材

准备符合 avatar/clip-catalogue.schema.json 的目录及对应本地视频，设置 defaults.speaking。默认片段应匹配 neutral / look_visitor / front，并通过权限、审核、标签、有效期、文件路径和 SHA-256 校验。当前仓库的正式目录为空，直接使用它会在启动前返回 clip_default_unavailable；这表示尚未配置正式素材。

启动前校验不代表永久授权。播放和心跳期间仍检查目录修订与撤销。联调可在仓库外使用明确标识的合成测试素材，但不能将测试审批视作正式形象验收。

## 测试 Agent 模式

在 museum-realtime 目录运行，替换下列路径：

```sh
npm run local -- --manifest /absolute/path/catalogue.json --media-root /absolute/path/media --mock-agent
```

启动后终端显示仅绑定 127.0.0.1 的临时浏览器地址。复制到本机浏览器，等待“已连接”，然后在终端输入问题并回车。Agent 返回明确的固定测试回答，不提供展品知识。

## HTTP Agent 模式

先按 agent-http-adapter.md 配置 B 服务，显式开启 canonical /v2/agent-events，并通过可信 Context Resolver 打开会话。由本机凭据管理方式设置 MUSEUM_AGENT_API_KEY 环境变量，再运行：

```sh
npm run local -- --manifest /absolute/path/catalogue.json --media-root /absolute/path/media --agent-origin http://127.0.0.1:8000 --session-id RESOLVER-OPENED-SESSION
```

必须明确选择一种 Agent 模式；不自动回退到 Mock。HTTP 模式不创建虚假的 Resolver 会话，不从终端接收 context 改写。凭据只读环境变量，不提供命令行凭据参数。浏览器 URL 自身含一次性本地会话能力凭据，启动时仅显示在终端；请勿作为日志或共享链接发布。

## 终端操作

| 输入 | 行为 |
|---|---|
| 普通文字 | 发起新轮次，最多 4096 UTF-8 字节；忙碌时拒绝并发提问 |
| /status | 显示当前状态、轮次和浏览器通道是否曾建立；播放健康另由心跳确认 |
| /interrupt | 取消当前回答，等待停播确认，再恢复监听 |
| /recover | 故障后等待复位确认再恢复监听，不重播旧问题 |
| /quit、Ctrl-C、SIGTERM 或输入 EOF | 取消旧轮次、尝试确认停播并关闭本机宿主 |

回答文字显示在终端，控制字符被清理。操作失败提示不回显原始异常、输入问题、路径或凭据。断线后若复位失败，应退出并重启，打开新的浏览器地址；不复用旧页面凭据。

退出时未获得停播确认会返回非零退出码并提示检查浏览器，但仍尝试释放宿主资源。未连接浏览器就退出也可能无法获得确认。播放器租约失效后会自行移除画面；资源释放不等同于已确认实体显示停止。

## 验证范围

新增测试覆盖参数与模式、空目录拒绝启动、CLI 提问/状态/打断/退出、凭据错误信息隔离、HTTP Resolver 会话与空 context 断言。真实 Chrome 使用仓库外的合成视频验证 CLI → Node → video 首帧、打断、第二轮和退出释放。正式数字人形象、真实 ASR/TTS、现场设备与自然度仍待验收。

本批最终回归：123 项 Node 测试通过，0 跳过；跨区 Avatar HTTP 集成的 CONFIRMED / UNKNOWN 两个场景通过。浏览器验证使用 Chrome 155、桌面 1100×800 和移动 390×844；页面身份、非空内容、无错误遮罩、首帧与退出交互通过，应用控制台错误为零。

## 浏览器真实音频输出（2026-10-18更新）

新增 --tts-config 参数可读取用户保存的TTS设置并通过浏览器WebAudio输出回答，需先点击宿主“启用声音”。不传此参数才沿用Mock TTS。启动命令、声画停止确认及验证边界见 browser-audio.md；ASR仍为文字模拟，实体声学验收尚未完成。
