# 豆包 TTS 2.0 接入

2026-10-18。已实现 DoubaoTtsProvider，模型资源固定为 seed-tts-2.0（豆包语音合成模型 2.0），默认使用官方示例公共音色 zh_female_vv_uranus_bigtts。当前实现支持官方 HTTP SSE 单向流式接口：每段文字一次性提交，PCM 分块返回；不是文本增量输入的双向 WebSocket 接口。

## 免费试用与凭据

官方提供免费试用额度，需在豆包语音控制台手动开通。是否有剩余额度、音色权限、有效期及到期后的扣费规则以账户控制台为准；豆包聊天应用免费不等于 TTS API 无限免费。代码不会开通服务、改变计费设置、自动重试或自动购买额度，也无法从合成响应证明一次调用只消耗免费额度。

本机安全配置 DOUBAO_TTS_API_KEY，使用**豆包语音控制台**生成的 API Key，不是普通聊天模型的 Key。不要把 Key 贴到聊天、写入源码、URL、命令行参数或提交仓库。本批开发环境尚未配置该变量，未发起真实 API 请求、未消耗账户额度。

可选环境变量 DOUBAO_TTS_SPEAKER 指定已授权的 2.0 音色 ID。默认音色仅是接入验证选择，正式导览声线仍需盲听自然度验收。

## 生成试听文件

在 museum-realtime 目录运行（事先确认控制台试用已开通且额度足够）：

```sh
npm run tts:doubao -- --help
npm run tts:doubao -- --text "您好，欢迎来到展厅。" --output /tmp/doubao-sample.wav
```

最多 500 个 Unicode 字符。输出为 24kHz、单声道、16bit PCM WAV；文件权限 0600，已有文件不会覆盖。只有服务端返回结束成功、PCM 完整且文件写入完成才报告成功。错误或取消时删除本次未完成文件，已有文件保持不变。

该命令用于试听，可手动打开生成文件；它不自动播放、不启动麦克风，也不等同于数字人声画同步验收。

## 接入已有会话

```js
import { DoubaoTtsProvider } from '../src/adapters/doubao-tts.js';
import { createLocalSession } from '../src/local/session.js';

const session = await createLocalSession({
  manifestPath, mediaRoot,
  agentOrigin, apiKey: agentApiKey, sessionId: resolverOpenedSessionId,
  ttsProvider: new DoubaoTtsProvider({
    apiKey: process.env.DOUBAO_TTS_API_KEY,
    speaker: process.env.DOUBAO_TTS_SPEAKER,
  }),
  audioSink, // 必须实现 streaming-tts.md 的实际播放确认接口
});
```

本机组装入口已支持 ttsProvider + audioSink；任意一个配置缺失都会拒绝启动，不能静默回退到 Mock。音频 sink 仍须由实际播放端实现；普通 npm run local 没有隐式启用豆包，仍明确显示 Mock TTS。

## 协议与故障

- 固定 HTTPS endpoint：openspeech.bytedance.com/api/v3/tts/unidirectional/sse。认证使用私有 X-Api-Key；资源 seed-tts-2.0；每次随机 X-Api-Request-Id。禁止重定向，不向客户端开放供应商 URL。
- 请求明确指定 pcm / 24000；不使用默认 MP3。与 StreamingTtsAdapter 的 pcm_s16le、24000Hz、单声道接口对应。
- 按 SSE 帧解析 code/data，UTF-8、网络分块与 CRLF 可跨边界；base64 严格校验，PCM 奇数字节边界跨帧拼接，再按偶数字节分块。
- code=0 的音频帧增量交付；code=20000000 才确认本次合成结束。供应商错误、缺失结束帧、空音频、非法 base64 或残缺 PCM 均失败。结束之前已播放的声音不能撤回，后续错误交给会话的 ERROR/停止流程处理。
- 默认 30 秒总截止时间（包括被下游背压暂停的时间，可配 1–120000ms），8MiB 响应总量、256KiB 单帧、4096 个事件、默认 2880000 PCM 字节。不会把整轮响应存入内存。
- 父级取消或超时中止 transport，关闭 reader；忽略 AbortSignal 的迟到响应也会清理，不能重新进入播放。仅输出安全错误码，不输出供应商原文、凭据或访客文字。

## 验证与实际完成状态

新增 11 项离线协议/文件测试，总计 158 项 Node 测试通过；跨区 Avatar HTTP 回归通过。测试使用注入的网络响应与记录型 sink，没有冒充云合成成功或真实声卡输出。

当前已完成：模型选择、供应商 transport、现有流式适配器与本机会话注入、可运行的 WAV 试听命令。待本机配置语音 API Key 并确认免费试用后，才能验证账户权限、真实声音、时延与用量；数字人内实时声卡输出及口型同步仍待后续接入。

官方依据（核对于 2026-10-18）：

- [HTTP Chunked/SSE 单向流式 V3](https://docs.volcengine.com/docs/DoubaoVoice/HTTPChunkedSSEUnidirectionalStreaming-V3?lang=zh)
- [HTTP 单向流式参数及音频格式](https://docs.volcengine.com/docs/DoubaoVoice/unidirectional-streaming-text-to-speech-http?lang=zh)
- [计费与免费试用概述](https://docs.volcengine.com/docs/DoubaoVoice/BillingOverview-15?lang=zh)
