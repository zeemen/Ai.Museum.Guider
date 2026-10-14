/* 展馆智能导览员 Agent · 运行时配置
 * ---------------------------------------------------------------------------
 * 本文件只包含 publicConfig 中的公开字段：publishableKey 仅用于标识应用，
 * 服务端按 Origin 精确校验，前端不持有任何长期密钥。
 */
window.GUIDE_CONFIG = {
  appId: 'wbapp_3ZC9h9PJxk3oyPKDSecLjO',
  appName: 'AI导览员数字人',
  agentName: '博小知',
  museumName: '华博文明博物馆',
  endpoint: 'https://ai-museum-guide.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_3ZC9h9PJxk3oyPKDSecLjO_Dr96BXrKuiBYTug8LBv93KkPBZE4KEQI',

  /* ---------------- 数字人表现层 ----------------
   * mode:
   *   auto  先上 SVG 保证任何设备都能立刻看到导览员，检测到展厅主机可达再热切到 UE
   *   svg   强制 2D 形象（公网分享、低配终端）
   *   ue    强制 UE 渲染（展厅大屏、一体机）
   */
  renderer: {
    mode: 'auto',
    svg: {
      followPointer: true,     // 观众看向哪，她就看向哪
      width: 400,
      height: 620,
    },
    ue: {
      // epic 官方像素流前端库 | ws 内置原生 WebRTC 客户端 | mock 本地占位 | off 关闭
      player: 'mock',
      // 展厅主机的像素流信令地址，例：ws://192.168.1.20:8888
      // 填了它（且 player 为 epic/ws），auto 模式才会自动切到 UE；留空则观众始终看 SVG 形象
      signalingUrl: '',
      // 留空则自动订阅第一个可用流
      streamerId: '',
      // 指令镜像通道：默认指向本站自带的 UE 指令网关（server/app-server.js 同端口挂载）。
      // 打开「UE 数字人」后，http://<站点>/ue-console/ 就能看到实时协议指令流。
      mirrorUrl: (typeof location !== 'undefined' && location.host)
        ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/'
        : '',
      // 未接入真实主机时，显示驱动指令流，便于 UE 团队对照联调
      showCommandMonitor: true,
      offlineAfterMs: 8000,
      quality: { MinQP: 22, MaxQP: 42, TargetBitrate: 16000 },
    },
  },

  /* ---------------- 语音 ----------------
   * cloud  走后端 /api/tts 拿音频 + 音素时间轴（口型最准，音色全馆统一）
   * browser 浏览器 SpeechSynthesis（零依赖，口型为近似）
   */
  tts: {
    provider: 'cloud',
    endpoint: '/api/tts',
    fallbackToBrowser: true,
  },

  /* ---------------- 对话大脑 ---------------- */
  dialogue: {
    apiBase: '/api',
    // 主动搭话：观众静默超过该秒数，数字人主动开口
    proactiveAfterSec: 45,
    proactiveMaxPerSession: 4,
    // 转人工：连续无法解决达到该次数则建议转人工
    escalateAfterUnresolved: 2,
    // 意图识别置信度低于该值时，走大模型兜底而非知识库直答
    intentConfidenceFloor: 0.42,
    maxRepliesPerTurn: 3,      // 回复给访客的快捷问题数量上限
  },

  // 本地调试（http://localhost）时 Origin 不匹配，可临时开启录制回放；
  // 生产环境保持 false。
  localPreviewFallback: false,
}
