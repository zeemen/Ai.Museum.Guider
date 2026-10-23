# 浏览器麦克风采集与本页检测

2026-10-18。本批新增实际麦克风采集模块及设置页“麦克风检测”，用户可在本页录音、查看音量、停止/取消、试听及下载16kHz WAV。尚未接入真实ASR、自动VAD或导览会话的语音触发；检测录音不会上传给模型、服务器或其他会话，也不会触发导览回答。

## 使用

运行 npm run tts:settings，在页面下方找到“麦克风检测”。只有点击“开始检测”后才创建采集上下文并请求浏览器麦克风权限；不请求摄像头。录制最长15秒，可提前结束；“取消并丢弃”会停止采集并移除本页试听。结束后可手动试听或下载，不自动保存到磁盘。

重新开始会替换上一段本页录音。离开页面时停止设备轨道、关闭AudioContext、释放Blob URL。停止采集不等于撤销浏览器记住的权限。授权弹窗可能需要用户手动关闭；取消后即使权限迟到授予，也会立即释放迟到的流，不重新开始录音或影响新一轮采集。

检测开始时暂停本页TTS试听，避免直接录入本页正在播放的声音。它不控制其他标签页或导览会话的播放，因此不是声学回声消除验收。

## 采集接口

MicrophoneCapture.start() 返回 {format:'pcm_s16le', sampleRate:16000, channels:1, frames:AsyncIterable<Uint8Array>, processing}。数据格式与流式ASR输入一致；跨进程上传与供应商识别仍待桥接。不得为方便接入将ASR密钥放进浏览器。

浏览器AudioContext明确使用16000Hz，由浏览器音频引擎转换设备输入采样率；不是把48kHz音频简单标记成16kHz。若上下文不支持16kHz或AudioWorklet加载失败，则报错并释放设备，不静默使用其他格式。

AudioWorklet打包每320个样本（20ms）为640字节小端PCM；单声道、有限值校验、浮点限幅。输出通道全零，不将麦克风直接回放到扬声器。正常停止会尝试冲刷剩余不足20ms样本，最多等待250ms，设备轨道优先停止。

帧队列默认最多50帧（1秒）；单消费者，慢消费者导致背压时中止采集，不持续积压。默认最长15秒、可配置1–60秒，本页下载按最多60秒PCM限额校验。ASR提前结束时可调用iterator.return()停止采集；异常、设备结束、取消与页面离开都进行清理。

Processing元数据仅记录浏览器报告的echoCancellation/noiseSuppression/autoGainControl状态；请求这些约束不代表硬件确实达到现场AEC或降噪指标。麦克风内容仅在当前页内存中，导出需要用户明确点击。

## 验证

186项Node测试全部通过（本批新增10项），覆盖队列限额、结束/取消、迟到授权、拒绝权限、采样率不支持、模块失败、设备结束、消费者提前关闭、时长上限、PCM转换和WAV格式；跨区Avatar HTTP回归通过。

Chrome155实际运行AudioWorklet：以48kHz合成正弦作为虚拟麦克风，验证输出为非静音16kHz WAV、本地试听、下载、轨道和上下文释放，以及取消后迟到授权不影响新录音。桌面1100×1000、移动390×844无横向溢出，无应用控制台错误。另模拟权限拒绝，验证可重试提示。真实云调用为0。

上述是浏览器虚拟输入验证，不是实体麦克风、ASR识别准确率、噪声展厅、VAD/AEC、自动打断或自然度验收。下一阶段应将采集流安全桥接到可信端ASR，选定实际识别服务并验证端到端语音会话。

参考：[getUserMedia权限与等待行为](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)、[上下文采样率](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/sampleRate)、[停止轨道](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrack/stop)。
