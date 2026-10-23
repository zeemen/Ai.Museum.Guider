# 浏览器实际 PCM 播放端

2026-10-18。新增 WebAudioPlayer、同宿主认证通道上的音频命令，以及 CLI 的 --tts-config。已保存的用户 TTS 配置现在可以用于导览回答的浏览器输出，不再只能生成试听文件。

## 启动

先用 npm run tts:settings 保存自己的语音服务、模型、音色与 API Key，再启动：

```sh
npm run local -- --manifest /absolute/path/catalogue.json --media-root /absolute/path/media --mock-agent --tts-config "$HOME/.config/museum-guide/tts.json"
```

mock-agent 只提供固定测试回答；真实 Agent 模式继续使用 --agent-origin 与 --session-id，语音参数不变。素材仍必须已经审核，正式目录为空时不会使用合成视频冒充正式形象。

打开终端显示的宿主地址，点击“启用声音”，再在终端输入问题。未启用声音时 CLI 不调用 Agent 或 TTS 服务，避免浏览器禁止自动播放时消耗额度。只保存设置不产生合成请求；输入问题后会使用所选账户合成，额度及费用由该账户决定。

不传 --tts-config 仍明确使用 Mock TTS。传入配置但 Key 缺失、格式不正确或播放失败时直接报错，不自动回退到 Mock。

## 编排与音频确认

createLocalSession 支持 ttsConfigPath + browserAudio:true；也可继续显式注入自定义 audioSink。两种输出方式互斥。配置读取为会话级快照，运行中修改设置不改变当前声线。

浏览器 AudioContext 只在用户点击按钮后创建/恢复。每个 PCM 块为24kHz、单声道、有符号16bit小端，转换为 Web Audio AudioBuffer 后排程；不依赖整段 WAV/MP3 下载。最多一块预排在当前块之后，由 Node 的 write 背压控制。

只有 getOutputTimestamp().contextTime 已到达本块开始位置，才返回 audio.played，并触发 TTS 首音标记。音频缓冲源结束且输出时钟到达末尾后才返回 drained；stop 停止并断开本代次声源，再等待输出时钟越过停止位置后确认。未确认停止的结果不能当成成功，也不能启动新代次输出。

输出时钟是浏览器提供的设备输出位置估计，不代替实体扬声器、声学回采、AEC 或口型同步验收。这里没有宣称已经达到 P95≤300ms 或自然度标准。

## 本机协议与失败行为

在原认证 loopback、单浏览器通道中增加 audio.chunk / audio.probe / audio.drain / audio.stop 及对应回执。仍使用七份冻结契约中的 event-envelope、同一个 trace 和协调器 seq 分配器；仅扩展内部 avatar/host-messages.schema.json，七份冻结 schema 不变。供应商 Key 不进入浏览器，浏览器只接收 PCM。

每块最多96000字节、每轮最多2880000字节；禁止跳号、重复分块、旧代次播放或旧停止影响新代次。audio.probe 维持独立租约，即使视频心跳还正常，缺少音频心跳也会停音；过期后不能被迟到 probe 复活。网络断开时浏览器销毁音频上下文，Node 故障会取消当前 token。

正常取消后，已撤销请求的迟到回执只在原序号、轮次、代次和类型完全匹配时返回204，不恢复请求。最多保留64份无音频内容的撤销关联信息，避免预期取消产生410控制台噪音；未知或不匹配的回执仍拒绝。

/interrupt、/recover、/quit 继续使用共同输出停止流程，等待声音与画面均确认停止。输出失败时保持故障状态，通过恢复重试；浏览器暂停声音时可重新点击启用声音，再恢复会话。关闭会话释放 HTTP 端口，关闭页面销毁 AudioContext。

## 验证

176 项 Node 测试通过，包括 PCM 转换、输出时钟确认、drain、分块顺序、停止并发、代次隔离、独立租约、取消及迟到回执状态。跨区 Avatar HTTP 回归通过。

Chrome 155 桌面1100×900、移动390×844端到端通过：保存用户模型配置→真实CLI启动→启用声音前零模型调用→用户模型HTTP请求→真实WebAudio输出时钟→正常播完→第二轮声画打断→退出后上下文及端口释放。另断开音频 probe、保留视频连接，验证音频租约自动停音、协调器进入ERROR并停止视频。无应用控制台错误。

测试使用临时合成PCM、测试视频及本机HTTP模型夹具，真实云调用为0。真实供应商账户声音、实体扬声器、麦克风、AEC/VAD及口型自然度仍需后续验收。

参考：[AudioContext输出时间戳](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp)、[AudioBufferSourceNode排程](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start)。
