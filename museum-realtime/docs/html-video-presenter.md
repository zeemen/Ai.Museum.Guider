# 浏览器视频宿主（第五批）

新增 `src/presenters/html-video.js`：无 Node 依赖的 HtmlVideoPresenter，可在浏览器或受控宿主渲染层使用。
本批完成实际 HTMLVideoElement 解码、首帧确认和停止资源释放；未更改七份冻结消息契约或真实素材目录。

## 接口

```js
import { HtmlVideoPresenter } from '../src/presenters/html-video.js';
const presenter = new HtmlVideoPresenter({
  container: document.querySelector('#avatar-stage'),
  loadTimeoutMs: 5000,
  revocationCheckMs: 100,
  onStopped: ({ generation, reason }) => { /* 更新宿主状态 */ },
});
```

present / stop 与 ReviewedAvatarAdapter 的本地 presenter 接口一致。
容器由宿主提供尺寸与布局；播放器只在该容器创建自己的 video，不改宿主其他节点。
默认静音、循环、内联播放，防止素材参考音与 TTS 叠加。

present 接受已授权的 Uint8Array bytes、mimeType 和 SHA-256，不接受任意媒体 URL 或文件路径。
先复制字节并用 Web Crypto 核对 SHA-256，再创建 Blob URL。
play() 成功且 requestVideoFrameCallback 确认非零尺寸的真实首帧后才显示并返回 displayed=true。
不支持首帧回调的浏览器明确失败，不能仅凭 loadedmetadata 声称已显示。
默认加载上限五秒，配置范围 1–30000ms。外层 ReviewedAvatarAdapter 的等待预算须与宿主加载预算协调。

每个 generation 拥有独立 video、Blob URL、取消监听和定时器。
取消/停止/替换会暂停 video、移除 src、调用 load、移除节点、撤销 Blob URL，并清理监听和定时器。
stop 只处理相同 generation；迟到的旧停止不会暂停新视频。
停止确认表示该视频已暂停并从 DOM 移除，不等同于已测得物理屏幕停止时延。

isCurrent() 在加载后、首帧后和持续播放期间检查。默认每 100ms 再检查一次（可配置 1–1000ms），
审核撤销、轮次失效或后续解码错误会撤下视频；浏览器后台节流意味着该频率不是现场实时 SLA。
destroy() 释放当前视频并禁止复用该宿主实例。

## 审核与部署边界

哈希验证只证明字节身份，不代表审核通过。ReviewedClipCatalogue、已认证 Context 和 Agent 权限仍在可信层执行。
纯浏览器不能直接读取 Node 文件目录；正式 Node→浏览器部署仍需受约束的宿主桥接及错误回传。
本批没有为该桥接引入任意 URL、通用脚本执行或设备控制接口。
真实目录仍为空，不把本地解码夹具登记成已审核导览素材。

## 验证

- `npm test`：98 passed、0 skipped；七个新增用例验证首帧前不确认、加载取消、代次隔离、持续撤销、
  字节篡改、超时/autoplay 失败、首帧后的解码错误以及 DOM/Blob 释放。
- 真实 Chrome 155.0.8059.80 + 已捆绑 Playwright，临时隔离浏览器配置、本机 loopback 页面。
  Browser 插件未列出；Playwright 自带 Chromium 缓存缺失，因此显式使用已安装 Chrome，不安装依赖。
- ffmpeg 生成临时 320×180 WebM 测试图，真实解码获得非零帧数、videoWidth/videoHeight 与播放时钟。
- 1100×800 桌面和 390×844 手机尺寸：页面身份/非空、无覆盖错误页、控制台零错误、无横向溢出。
- 实测播放 → 新代次 → 旧停止被忽略 → 正常停止，以及撤销审核、加载后立即取消；停止后视频节点为零。

浏览器 QA 页、脚本、视频、截图和详细报告均位于临时目录 `/tmp/museum-video-qa/`，未提交到产品源码或素材目录。
本批实测 WebM；MP4 编码兼容性、其他浏览器/平台、正式跨进程宿主桥接、真实形象、口型/TTS/AEC 与现场五维验收仍待完成。

后续进展：第六批已实现本机 Node→浏览器受控桥接，见 `browser-host-bridge.md`。
上文“正式桥接待实现”为第五批时点记录；真实语音、素材和现场验收仍未完成。
