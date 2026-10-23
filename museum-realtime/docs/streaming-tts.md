# 流式 TTS 与播放确认接口

2026-10-18。新增 StreamingTtsAdapter 和 ConversationSkeleton 的 ttsFactory，用于连接供应商规范化 PCM 流与可信播放端。此批完成 B04 Task 011 的接入基础，不代表云合成、声卡输出、声音自然度或 G2/G7 已验收。现有 npm run local 仍默认 Mock TTS，不产生声音。

## 组装

```js
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { StreamingTtsAdapter } from '../src/adapters/streaming-tts.js';

const runtime = new ConversationSkeleton({
  ttsFactory: deps => new StreamingTtsAdapter({ ...deps, provider, sink }),
  // 其余 Agent、ASR 和审核视频配置按各自接入文档组装。
});
```

provider 和 sink 都是可信服务端配置，不接收访客 URL、密钥或原始代码。provider.synthesize({segment, turnId, format, sampleRate, channels, signal}) 返回（或异步返回）AsyncIterable<Uint8Array>。每段传入克隆后的冻结 speech-segment，输出固定为 24kHz、单声道、pcm_s16le；其他编码须在供应商层显式转换。

sink.create({turnId, generation, format, sampleRate, channels, signal}) 同步创建专属于本轮代次的播放 session，必须实现：

| 方法 | 确认语义 |
|---|---|
| write({bytes, segmentId, signal, isCurrent}) | 返回 Promise<{played:true}>；至少等到本块实际开始播放后确认。只排队不能返回 played |
| drain() | 所有已交付音频实际播完后返回 {drained:true} |
| stop() | 取消队列、停止该 session 的输出、释放其资源后返回 {stopped:true} |

上述是真实播放端必须履行的接口约定，本批用记录型 sink 验证流程，尚无声卡级确认。sink 应在每次提交及异步恢复时检查 signal/isCurrent；旧 session 的 stop 不得操作后续代次的声音。sink 不得静默降级为记录器。

## 流式与计时

按段按块串行拉取，await write 后才读取下一块，实现背压，不把整轮 PCM 存入内存。首块获得 played 确认后才触发 T5，协调器继而记录 T7 并进入 AI_SPEAKING；队列接收成功不计作首音。各段顺序沿用 Agent 的 speech_plan。

tts.segment 在对应段全部 PCM 获得播放确认后发布，duration_ms 根据实际 PCM 字节数计算（48 bytes/ms），不是使用估算时长冒充实测。所有段结束后等待 drain，随后 stop 释放 session，最后才允许协调器完成本轮并复位画面。

## 限额与故障

- 每轮最多 32 段、32768 UTF-8 文本字节，段 ID 不得重复、turn_id 必须一致；校验在调用合成或分配播放 session 之前完成。
- 每块 PCM 2–96000 字节，必须偶数字节；默认总量最多 2880000 字节（60 秒），最大可配置 5760000。
- 默认总截止时间 60 秒，可配 1–120000ms，涵盖合成启动、流读取、write 和 drain。
- 清理 stop 单独默认 1000ms，可配 1–10000ms；失败或没有 stopped 确认必须向调用方报错。该截止时间是资源清理上限，不是产品打断时延达标证据。
- 取消会立即中止 signal 并丢弃迟到结果；即使供应商忽略取消，调用者仍能收口。iterator.return() 最多调用一次且不阻塞退出。
- 正常结束、异常、超时、取消都会尝试停止播放；停止失败保留故障 session，阻止新合成。后续显式 stop/recover 可重试，确认停止后才能开启新一代。
- 向会话上报的是安全错误码，不回显原始供应商或设备异常。

## 协调器生命周期

注入的 TTS 必须同时提供 run 和 stop，构造时在创建 Avatar 资源前校验。默认 Mock 路径保持兼容。

interrupt、recover、close 并行请求 Avatar 与 TTS 停止并等待两者结果；任一失败都不能返回成功确认。取消旧 token 先于等待。TTS 合成或播放失败时，协调器进入 ERROR、取消旧 token、尝试停止声画，不会让画面继续正常回答；未确认停播时仍须通过恢复流程重试。

七份冻结契约未修改；PCM 与播放确认仅是进程内接口，没有向浏览器下发任意音频 URL，也没有新增 A→B 字段。

## 验证与剩余工作

147 项 Node 测试全部通过（新增 14 项）：背压、首音等待、迟到流/迟到播放确认、超时、非法/超量/空 PCM、段关联、停止失败与重试、并发停止、关闭等待声画，以及失败后恢复。跨区 Avatar HTTP 集成 CONFIRMED/UNKNOWN 回归通过，仍使用 Mock ASR/TTS。

后续需要供应商 transport、真实播放 sink、音频采集、VAD/AEC、口型同步与现场自然度实测。不能把本批记录型音频确认当作实体声卡或现场打断验收。

生命周期改动后另以 Chrome 155 回归原 CLI：首帧、打断、第二轮、退出后 video 移除与端口释放全部通过，无应用控制台错误。此浏览器回归仍使用合成视频与 Mock TTS，仅验证兼容性。

## 豆包供应商补充（2026-10-18）

DoubaoTtsProvider 已实现 seed-tts-2.0 官方 SSE transport，可注入本模块；本机会话支持 ttsProvider/audioSink 成对注入，并提供 tts:doubao WAV 试听命令。真实账户调用尚待配置语音 Key 与确认试用额度；实际播放 sink 仍未接入。详情见 doubao-tts.md。

## 浏览器输出端补充（2026-10-18）

实际 WebAudio sink 与认证宿主音频通道已实现，用户TTS配置可通过 local --tts-config 生效。PCM 排程后等待浏览器输出时钟确认首音、播完与停止；取消、断线和租约失效均停音。详见 browser-audio.md。该验证使用合成PCM，不代表真实云声音或实体声学验收。
