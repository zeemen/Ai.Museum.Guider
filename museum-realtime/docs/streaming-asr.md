# 流式 ASR 接入边界

2026-10-17。StreamingAsrAdapter 将可信 provider 的增量识别结果接入 ConversationSkeleton；保持现有 asr.partial / asr.final 信封、同一 trace 和统一 seq 分配器。七份冻结契约未修改。

本批是 B04 Task 009 的接入基础，不代表云 ASR、麦克风、VAD/AEC、真实语音或 G2 已通过验收。测试 provider 仅用于验证接口行为，不替代真实识别。现有 npm run local 的终端文字输入仍默认使用 Mock ASR。

## 服务端组装

```js
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { StreamingAsrAdapter } from '../src/adapters/streaming-asr.js';

const runtime = new ConversationSkeleton({
  asrFactory: deps => new StreamingAsrAdapter({ ...deps, provider }),
  // Agent、审核目录与 Avatar 继续按现有接入说明注入。
});

await runtime.handleUtterance({ audio: {
  format: 'pcm_s16le', sampleRate: 16000, channels: 1,
  frames: pcmFrames, // AsyncIterable<Uint8Array>，由可信采集层提供
} });
```

provider 是应用可信配置提供的对象，不来自访客输入。它实现 transcribe({audio, signal, turnId})，返回或异步返回 AsyncIterable 的规范化结果：

```js
{ type: 'partial', text: '青铜' }
{ type: 'final', text: '这件青铜器是什么年代的？', confidence: 0.95 }
```

供应商层负责认证、固定 endpoint、连接协议及原始响应转换；不得把密钥、原始供应商异常或音频写入本地事件。不能把浏览器提供的 URL 当作语音服务地址。此次未引入任何供应商 SDK、远端请求或收费调用。

## 流与边界

- 音频固定为 16kHz、单声道、有符号 16bit 小端 PCM；每帧 2–64000 字节，必须是偶数字节。压缩格式或其他采样率应由采集/解码层显式转换。
- 默认每轮最多 1920000 字节（60 秒 PCM）、256 个结果；单个文本最多 4096 UTF-8 字节，超出直接失败，不截断为可能改变含义的句子。
- 音频按 provider 拉取传递，拷贝后交付，累计校验字节；不提前收集整段音频。provider 必须消费此流并遵守下游背压，不另建无界队列。
- 第一个合法且非空的 final 结束识别，后续结果不发布。无 final、空 final、非法 confidence、超大结果均失败；只有最终识别文本可以进入 Agent。
- 默认总截止时间 60 秒，包括 provider 启动、读取与等待 final；配置范围 1–120000ms。达到字节上限不代表已经语义说完；EOT/VAD 仍由采集与轮次层实现。
- token 取消及截止时间都会中止 AbortSignal，丢弃迟到结果并注销监听、清理定时器、对结果与输入 iterator 最多调用一次 return()。
- 即使 provider 忽略 signal，调用者仍可收口；忽略取消的底层工作可能继续结束，不能将此行为表述为远端计算已停止。provider.return() 不响应时不阻塞会话关闭。

## 会话错误与恢复

asrFactory 是可选的服务端注入点；默认保持 MockAsr。ASR 失败不会调用 Agent，发布安全的 asr.error / asr_request_failed，取消旧 token，从用户发言状态进入 ERROR。调用 recover() 仍须等待 Avatar reset 确认，再允许新一轮输入。关闭过程中取消识别，迟到 final 不生成 Agent 请求。

## 验证与待办

133 项 Node 测试通过，包括 PCM/结果边界、partial/final 顺序、卡住的启动与读取、超时、同步取消、迟到结果、清理一次语义，以及识别失败→恢复→新一轮的编排回归。跨区 Avatar 集成另行回归。

后续接入真实 provider、可信音频采集、VAD/AEC 与流式 TTS，再采集 G2 时延和打断指标。当前运行进程未配置 DASHSCOPE_API_KEY、VOLCENGINE_API_KEY、MUSEUM_ASR_API_KEY 或 MUSEUM_TTS_API_KEY；线上语音验证需在本机安全配置所选服务凭据，不应把密钥贴入聊天或提交仓库。

## 浏览器采集补充（2026-10-18）

MicrophoneCapture已实现与本接口相同的16kHz/单声道/pcm_s16le帧流，并在设置页提供本地检测。当前仅在浏览器内使用，尚无跨进程上传及真实ASR供应商连接；不能将其计作端到端语音识别验收。
