> 2026-10-19 更新：新配置的 ASR/TTS 默认采用腾讯云语音，保留豆包与兼容服务选择，已有配置不自动迁移。腾讯云凭据与接入见 [腾讯云语音](tencent-speech.md)。

# 用户自选 TTS 服务、模型与 API

2026-10-18。新增本机 TTS 设置页，用户自己选择语音服务、模型和音色，输入自己的 API Key，保存并手动生成试听。不会强制使用豆包，也不会把普通聊天模型当作语音模型。

## 打开设置

在 museum-realtime 目录运行：

```sh
npm run tts:settings
```

终端显示临时本机地址，将其打开即可。服务仅绑定 127.0.0.1；地址 fragment 中含访问凭据，不要分享。页面打开后清除 fragment，并将临时访问凭据保存在当前标签的 sessionStorage 以支持刷新；API Key 不存入浏览器存储。

## 可选服务

| 选项 | 用户可配置 | 说明 |
|---|---|---|
| 豆包语音合成 2.0 | 音色 ID、豆包语音 API Key | 当前豆包适配器支持 seed-tts-2.0，模型 ID 固定；使用官方固定地址 |
| OpenAI 兼容语音服务 | 模型 ID、音色 ID、API 基础地址、Key | 服务必须实现 POST {baseUrl}/audio/speech，支持 response_format=pcm，返回24kHz/单声道/16bit小端原始 PCM |

兼容接口可接用户自己的云服务、代理或本地服务；这不代表任意厂商的原生语音协议都已支持。原生协议不同的服务仍需独立适配器。远端基础地址须 HTTPS；仅本机 loopback 允许 HTTP。地址不可含用户名、密码、query 或 fragment；请求禁止重定向。

模型、音色与权限以服务商提供的信息为准。豆包免费试用及其他供应商费用由用户账户决定，本设置页不承诺免费、不购买或变更计费。

## 保存与试听

1. 选择服务，填写模型/音色和 API；兼容服务还需基础地址，如 https://api.example.com/v1。
2. 保存设置。保存不调用模型，也不验证账户权限。
3. 点击“生成试听”，使用已保存配置合成固定短句，再通过音频控件手动播放。该操作可能消耗服务额度。

Key 保存后页面只显示是否已配置，不回显原文。留空仅在同一服务、同一地址时保留旧 Key；换服务或改地址必须提供新 Key。可勾选“清除已保存的密钥”。编辑配置后须重新保存才能试听；配置变动期间返回的旧试听不会显示。

默认配置文件为 ~/.config/museum-guide/tts.json，原子写入、文件权限0600；新建目录权限0700。密钥以本机文件保存，不上传到项目服务、不放入日志或 Git；不应自行分享该配置文件。读取时拒绝符号链接、超大文件或非私有权限文件。若用户手动改变权限，需恢复私有权限后再启动。

设置服务验证 Bearer 访问凭据与 Host/Origin，拒绝跨站请求。设置读取和保存返回值只包含 hasApiKey，错误不会返回供应商正文。试听只在显式点击后调用所选 endpoint；关闭连接或关闭设置服务会中止试听请求。

## 新会话读取配置

支持音频输出的会话在创建时读取快照，避免用户保存新设置突然切换正在播放的声音：

```js
const session = await createLocalSession({
  manifestPath, mediaRoot, agentOrigin, apiKey: agentApiKey,
  sessionId: resolverOpenedSessionId,
  ttsConfigPath: userConfigPath, // 默认设置页的 ~/.config/museum-guide/tts.json
  browserAudio: true, // 使用浏览器WebAudio输出，也可显式注入自定义audioSink
});
```

设置缺少 Key、服务不支持，或既未指定 browserAudio:true 又未提供 audioSink 时必须报错，不自动使用 Mock。现在可在 npm run local 中传 --tts-config 读取配置并使用浏览器声音；不传该参数才使用 Mock。详见 browser-audio.md。浏览器输出确认不代替实体声学验收。

## 验证

168 项 Node 测试通过，覆盖密钥保留/清除、改 endpoint 清密钥、私有文件、认证/跨站、PCM边界、超时、试听WAV，以及保存配置→新会话→用户模型HTTP请求→流式TTS的完整编排。

Chrome 155 桌面1100×1100、移动390×844验证通过：切换服务、填写模型和Key、保存不联网、刷新保留选择但不回显Key、生成试听并解码播放、更换地址清Key、移动无横向溢出。无应用控制台错误；网络响应与试听音频使用合成夹具，未调用真实云模型或消耗额度。

协议依据：[OpenAI Create speech](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create)、[官方PCM格式说明](https://github.com/openai/skills/blob/main/skills/.curated/speech/references/audio-api.md)。豆包协议见 doubao-tts.md。

## 麦克风检测补充（2026-10-18）

页面下方新增本页麦克风检测：点击授权后最多录15秒，可结束、取消、试听或下载；音频不上传且不会调用模型。采集格式为16kHz PCM，真实识别与导览会话触发尚待接入。详情见 microphone-capture.md。
