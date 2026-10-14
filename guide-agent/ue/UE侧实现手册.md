# UE5 侧实现手册

> 配套文档：[`驱动协议-v1.md`](./驱动协议-v1.md)（报文契约）· [`MetaHuman映射表.md`](./MetaHuman映射表.md)（数值表）
> 本文讲「UE 里具体怎么做」，读完应能独立完成数字人接入。

---

## 1. 整体架构

```
┌──────────────────────── 浏览器（观众端） ────────────────────────┐
│  对话 UI（气泡/快捷问题/语音/满意度）                              │
│  ├─ <video> 播放像素流画面                                        │
│  └─ 对话大脑：意图识别 → 知识库 → 大模型 → 转人工 → 云库持久化      │
└───────────────┬──────────────────────────────┬──────────────────┘
                │ ① WebRTC 视频流（下行）        │ ② 驱动指令（下行）
                │    含音频                      │    协议 v1 JSON
                ▼                                ▼
        ┌───────────────┐              ┌──────────────────────┐
        │ UE 像素流实例  │◀─────────────│ UE 侧指令网关         │
        │ MetaHuman 渲染 │  ③ 指令转发   │ (WebSocket Server)   │
        └───────────────┘              └──────────────────────┘
                ▲
        ┌───────┴───────┐
        │ Cirrus 信令服务 │  （UE 自带 SignallingWebServer）
        └───────────────┘
```

要点：
- **浏览器不直接跟 UE 说话**，中间隔一个「指令网关」。网关是普通 WebSocket 服务，负责把协议的 JSON 转成 UE 能吃的形式（蓝图事件 / 消息总线 / UDP）。
- 指令网关可以跑在**同一台展厅主机**上（推荐），也可以跑在后端服务器上。
- 视频流与指令通道**互相独立**，任一条断了另一条仍可用。

---

## 2. 部署像素流（一次性工作）

### 2.1 打包 UE 项目

```
编辑器 → 平台 → Windows/Linux → 勾选 Pixel Streaming
  或命令行：
  RunUAT.bat BuildCookRun -project=Guide.uproject -platform=Win64 ^
    -cook -build -stage -pak -archive ^
    -archivedirectory=D:\Build ^
    -PixelStreamingURL=ws://127.0.0.1:8888
```

### 2.2 启动

```bat
:: ① 信令服务（UE 自带，Node 版）
cd Engine\Source\Programs\PixelStreaming\WebServers\SignallingWebServer
node cirrus.js --publicIp 192.168.1.20 --httpPort 8080 --streamerPort 8888

:: ② UE 实例
Guide.exe -PixelStreamingIP=127.0.0.1 -PixelStreamingPort=8888 ^
          -RenderOffScreen -ForceRes -ResX=1920 -ResY=1080 -FPS=30
```

| 参数 | 说明 |
|---|---|
| `-RenderOffScreen` | 展厅一体机可去掉，让画面直接上大屏 |
| `-ForceRes -ResX/-ResY` | 锁定分辨率，避免串流时抖动 |
| `-FPS=30` | 数字人 30fps 足够；60fps 会显著吃 GPU 与带宽 |
| `-AudioMixer` | 必须开，否则声音传不出来 |

### 2.3 GPU 主机要求

| 项 | 最低 | 推荐 |
|---|---|---|
| GPU | RTX 3060 12G | RTX 4070 / A4000 以上 |
| 显存 | 8 GB | 12 GB+（MetaHuman + 毛发 + SSS 很吃显存） |
| CPU | 8 核 | 12 核 |
| 内存 | 32 GB | 64 GB |
| 带宽 | 内网千兆 | — |

> 单台机器可同时串流 2~4 路（看画质设置）。展厅多屏并发要给足 GPU。

---

## 3. UE 侧需要实现的两个组件

### 3.1 组件一：指令网关（Instruction Gateway）

**职责**：接收协议 v1 的 JSON，校验、查表、派发到蓝图事件。

推荐用 **UE 内置的 WebSocket 客户端**（`WebSockets` 插件）+ 一个 Blueprint Function Library，或直接在 C++ 里做。

**监听事件流**（Blueprint 侧）：
```
Event BeginPlay
  → Create WebSocket (url = ws://127.0.0.1:8890)
  → Bind Event OnMessage
  → 发送 hello 握手
```

**收到消息后**（伪代码，Blueprint 里按此连线）：

```
OnMessage(JsonString)
  ├─ Json parse → Struct: FGuideCommand { v, proto, type, id, ts, seq, payload }
  ├─ 校验 proto == "guide-driver" 且 v == 1
  │     否 → 回 ack{error:"protocol_version_mismatch"}；return
  ├─ 校验 seq > LastSeq
  │     否 → 丢弃（乱序的旧指令）；return
  ├─ LastSeq = seq
  └─ switch(type)
        "control"    → GuideControlHandler.Handle(payload)
        "mood"       → GuideMoodHandler.Handle(payload)
        "expression" → GuideExpressionHandler.Handle(payload)
        "gesture"    → GuideGestureHandler.Handle(payload)
        "gaze"       → GuideGazeHandler.Handle(payload)
        "speak"      → GuideSpeakHandler.Handle(payload)
        default      → 忽略（不要断连）
```

> 另一个更省事的选择：中间不过 Node 网关，直接把 UE 的 WebSocket 客户端连到后端。但**展厅场景建议用本机网关** —— 断网时展厅仍能内部通信，且便于本地抓包排错。

### 3.2 组件二：表现执行器（Performance Executor）

拆成 5 个小模块，各自独立可测：

| 模块 | 输入 | 输出 | 落在 UE 里是什么 |
|---|---|---|---|
| `MoodDriver` | mood.name + arkit 权重 | 面部 TargetWeights | AnimBlueprint 上的 Curve 驱动 |
| `GestureDriver` | gesture.animSeq | 上半身 Montage 播放 | AnimMontage + Layered Blend |
| `GazeDriver` | x / y / headTurn | 眼球 + 头颈骨骼旋转 | Control Rig 的 Aim IK 或骨骼约束 |
| `LipSyncDriver` | visemes 时间轴 | 19 条 blendshape 曲线 | Level Sequence 或 AnimBlueprint 时间轴 |
| `SpeechGate` | speak.state | 音频播放 / 停止 | Audio Component + MetaSound |

---

## 4. 关键模块实现细节

### 4.1 LipSyncDriver —— 口型（最容易做砸的地方）

**做法：把 viseme 时间轴预编译成一条 Level Sequence，一次性提交给 Sequencer。**

理由：时间轴是离线拿到的（整句一次性下发），逐帧轮询反而容易抖动。

```
On speak:start(visemes[], duration)
  ├─ 生成 LevelSequence（或复用一个空的、清空轨道）
  ├─ for each v in visemes:
  │     for each (blendshape, weight) in 映射表[v.p]:
  │         Track = Sequence.AddTrack(MetaHuman.Face.<blendshape>)
  │         Track.AddKey(v.t0, weight)
  │         Track.AddKey(v.t1, weight)      // 保持
  │         // 段与段之间自动插值，得到连续口型
  ├─ Sequence.SetPlaybackEnds(duration)
  └─ Sequence.Play()
```

**三个坑**：

1. **段与段之间必须有插值。** 每段首尾都打关键帧，中间由 Sequencer 的自动切线补间 —— 否则口型会一跳一跳。
2. **`sil` 段要把 `jawOpen` 归零**，否则嘴一直张着。
3. **收到新的 `speak:start` 要先 `Stop()` 再重建** Sequencer，不能叠加。

**调试技巧**：先在协议监视器（浏览器右下角）拿到一条真实 `speak` 指令，把 `visemes` 数组复制到一个测试 Level Sequence 里，静态逐段检查每个音素的口型对不对 —— 比反复跑全链路快得多。

### 4.2 GestureDriver —— 动作

```
On gesture(name, animSeq, blendIn, blendOut)
  ├─ Row = AnimDataTable.FindRow(animSeq)
  │     找不到 → 静默忽略（资源还没做完是常态）
  ├─ Montage = Row.Montage
  ├─ Montage.SetBlendIn(blendIn / 1000.0)
  ├─ Montage.SetBlendOut(blendOut / 1000.0)
  └─ UpperBodySlot.Play(Montage)
```

**AnimDataTable 结构**（一行一个动作）：

| Column | Type | 例 |
|---|---|---|
| `name` | Name | `present` |
| `animSeq` | Name | `AS_Guide_PresentLeft` |
| `Montage` | Object | `AM_Guide_PresentLeft` |
| `Slot` | Name | `UpperBody` |
| `bLoop` | Bool | false |

> 用 DataTable 而不是硬编码，是为了美术后续加动作时**不用改代码**。

**动作与口型的混层**：动作走上半身 Slot（Layered Blend per Bone），口型走面部曲线，两者互不干扰。

### 4.3 MoodDriver —— 情绪

```
On mood(name, arkit, intensity, duration)
  ├─ 若 name 未知 → 退回 idle
  ├─ TargetWeights = MoodTable[name].Weights
  ├─ 叠加协议给的 arkit（若不为 null 则覆盖）
  ├─ 全局乘 intensity
  └─ FaceCurveInterp.To(TargetWeights, duration / 1000.0)   // 不要瞬间切
```

`MoodTable` 直接照抄 [`MetaHuman映射表.md`](./MetaHuman映射表.md) 第二节。

### 4.4 GazeDriver —— 视线与转头

```
On gaze(x, y, headTurn)
  ├─ EyeAimTarget = (x * 25°,  y * 15°)        // 眼球：转得快、幅度小
  ├─ HeadYaw = headTurn * 0.6                   // 头颈：系数 0.6，别生硬
  ├─ NeckPitch = -y * 4°
  ├─ SpineYaw = HeadYaw * 0.15                  // 脊椎轻微跟随，真人会这样
  └─ 全部走 Spring Interp（刚度 8~12），不要直接 Set
```

### 4.5 SpeechGate —— 音频

像素流部署下 `audioUrl` 为 `null`，音频由 UE 侧播：

```
On speak:start
  ├─ TTS 音频从哪来？
  │     方案 A：后端 /api/tts 已生成音频文件 → 由网关把 URL 一起下发，UE 用 Media Player 播
  │     方案 B：UE 内置 TTS 插件（如 RuntimeSpeech / 讯飞 UE SDK）
  │     方案 C：音频随像素流回传（需在 UE 内把 TTS 输出接到 Audio Component）
  ├─ AudioComponent.Play()
  └─ 播完 → 通过网关回 ack{state:"done"}
On speak:stop / control:interrupt
  └─ AudioComponent.FadeOut(0.15)
```

> **务必实现 `ack{state:"done"}`**。不实现的话，浏览器端每轮都要等 `duration + 1.2s` 的兜底超时，观众会感觉到明显的"发呆"停顿。

---

## 5. 指令网关参考实现

随应用附带了一个可直接运行的网关（Node，零依赖）：

```bash
cd guide-agent/server
node ue-gateway.js --port 8890 --forward ws://127.0.0.1:8891
```

- `--forward` 指向 UE 侧的 WebSocket 监听（或留空，仅作为调试落点）
- 启动了 `--mock` 时，网关自己扮演 UE，把收到的指令打印出来并回 ack，**用于 UE 未就绪时先跑通全链路**

浏览器侧配置：

```js
// config.js
renderer: {
  mode: 'ue',
  ue: { player: 'ws', signalingUrl: 'ws://192.168.1.20:8080', streamerId: '' }
}
```

> `signalingUrl` 是**像素流信令服务**地址（Cirrus，默认 8080），不是指令网关地址。
> 指令通道目前走像素流的 `sendDataChannel`；如果改用独立网关，把 `renderer-ue.js` 里 `mountWs()` 的 `sendSig`/`conn.channel` 换成指向网关的 WebSocket 即可。

---

## 6. 联调流程（按顺序做，别跳）

### 阶段一：链路验证（不需要 GPU 主机）

1. `config.js` 设 `renderer.ue.player = 'mock'`
2. 打开应用，右下角出现**驱动指令监视器**
3. 问几个问题，确认每轮都产生完整的 `interrupt → mood → gesture → speak → mood(listening)` 序列
4. 把这些 JSON 复制给 UE 同学 —— 这就是 UE 要对齐的输入

### 阶段二：协议对齐（UE 侧单独跑）

5. UE 里实现指令网关，用 Postman / `websocat` 直接灌协议文档第 7 节那串报文
6. 逐条确认：表情切换、动作播放、口型时间轴、打断响应

### 阶段三：端到端

7. 启动 Cirrus + UE 实例
8. `config.js` 设 `player: 'ws'`，`signalingUrl` 填展厅主机地址
9. 打开应用 → 右上角状态角标应显示「数字人在线」
10. 问一轮问题，检查：**口型是否对上、动作是否自然、打断是否干脆**

### 阶段四：异常场景（展厅必测）

| 场景 | 期望表现 |
|---|---|
| 拔掉展厅主机网线 | 浏览器显示「数字人信号中断（请检查展厅主机）」，**对话功能仍可用**（自动退回 SVG 形象） |
| UE 崩了重启 | 浏览器 8 秒内检测到离线，重连后自动恢复 |
| 观众在数字人说话时插话 | 250ms 内停下来转聆听 |
| UE 收到未知 `gesture` | 静默忽略，不报错、不崩溃 |
| WiFi 抖动导致指令乱序 | `seq` 校验丢弃旧指令，动作不乱序 |

---

## 7. 上线前检查清单

- [ ] 协议版本握手能正确协商，版本不匹配有明确报错
- [ ] `seq` 单调校验已实现，乱序指令被丢弃
- [ ] `speak:start` 的音频不会双声（浏览器不播，UE 播）
- [ ] `ack{state:"done"}` 已回传
- [ ] `interrupt` 响应 < 250ms
- [ ] 未实现的 mood / gesture 静默忽略
- [ ] blendshape 叠加后 Clamp 到 1
- [ ] 静止时有呼吸、眨眼、微环顾（不是雕塑）
- [ ] 连续问 20 轮，内存不持续上涨（Level Sequence 要复用，不要每轮新建不释放）
- [ ] 断网 / 重连 / UE 重启三种异常都有明确状态提示

---

## 8. 常见问题

**Q：数字人嘴动但没声音？**
A：`-AudioMixer` 没开，或浏览器自动播放策略拦了。让观众先点一下页面任意位置。

**Q：画面糊 / 卡顿？**
A：先降 `TargetBitrate`（`config.js` → `renderer.ue.quality`），再降分辨率/帧率。MBR（多码率）会让 WebRTC 在中低带宽下自动降质，内网千兆通常可跑 20Mbps。

**Q：口型对不上人声？**
A：三种可能 —— ① TTS 的时间戳本身不准；② UE 侧音频起播时刻与 viseme 原点没对齐（`speak` 指令的 `ts` 是下发时刻，音频起播才是原点）；③ Level Sequence 的帧率与工程帧率不一致导致被吸附。**先查②**。

**Q：延迟高？**
A：像素流固有延迟约 60~120ms。若体感明显更差，检查：`-FPS` 是否设太高、是否开了 `-RenderOffScreen` 却没给足 GPU、网络是否走了 WiFi 而没走网线。
