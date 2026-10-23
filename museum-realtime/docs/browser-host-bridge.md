# Node → 浏览器受控宿主桥接（第六批）

新增 BrowserVideoHost 与 browser-host-client，通过仅绑定 127.0.0.1 的本地 HTTP 通道，
将 Node 审核后的字节交给 HtmlVideoPresenter，等待真实首帧和停止回执。
七份冻结 schema 未修改；新增内部控制消息契约 `avatar/host-messages.schema.json`，继承 A event-envelope。

## 组装

```js
let host;
const sk = new ConversationSkeleton({
  sessionId: resolverOpenedSessionId,
  agentAdapter, // 已配置的只读 Agent 接入
  avatarFactory: (deps) => {
    host = new BrowserVideoHost({ ...deps, onFault: deps.onHostFault, timeoutMs: 6000 });
    return new ReviewedAvatarAdapter({ ...deps, catalogue, presenter: host, presenterTimeoutMs: 7000 });
  },
});
const { url } = await host.ready;
// 将 url 受控交给本机浏览器；包含临时能力凭据，不写入日志或持久化报告。
// ready 仅表示服务已监听；浏览器显示“已连接”后再开始接待。
// 会话结束：await host.close();
```

模块位置：`src/presenters/browser-video-host.js`、`browser-host-client.js`、`host-protocol.js`。
真实目录保持为空；上述 catalogue 必须由可信配置加载审核目录，不能来自 Agent/浏览器请求。
未接入真实视频时，审核门禁继续拒绝播放，不能用测试目录或身份参考图替代。

## 认证与边界

每个宿主生成独立的 256-bit 临时能力凭据，bootstrap URL 的 fragment 携带，浏览器启动即清除 fragment。
后续请求使用 Authorization 头；Agent 的 API key 不发送给浏览器。
校验 Host 与 Origin，不启用跨域访问；静态页面和模块仅允许固定路由，不能读取任意文件或执行脚本。
使用 CSP、no-store、no-referrer 与 nosniff。页面不提供任意 URL、素材选择或业务动作入口。
一个宿主只绑定一个随机 renderer client ID；第二个页面/自动重载不能接管现有会话，返回 409。
本批不自动重连或重播。浏览器重建需要关闭旧宿主并在可信组装层建立新会话。

素材数据是已校验字节的 Base64，默认上限 64MiB，可降低；这会产生编码、JSON 和内存复制开销。
HTTP ACK 正文最多 8KiB，最多八个待确认交换。每条控制消息均为 A event-envelope。
此服务只用于本机宿主，不是馆内任意远程终端可访问的通用媒体服务。

## 协议与序号

| 方向 | type | 作用 |
|---|---|---|
| Node → 浏览器 | ui.host_ready | 固定协议版本及会话/trace 绑定 |
| Node → 浏览器 | avatar.present | 校验字节、内容 hash、代次及初始租约 |
| Node → 浏览器 | avatar.stop | 指定代次停止 |
| Node → 浏览器 | avatar.probe | 审核/轮次仍有效时续租并检查画面状态 |
| 浏览器 → Node | avatar.displayed | 真实非零首帧及尺寸确认 |
| 浏览器 → Node | avatar.stopped | 指定代次已停止 |
| 浏览器 → Node | avatar.health | loading / displayed / stopped |
| 浏览器 → Node | avatar.failed | 有限的失败码，不携带原始错误或路径 |

ConversationSkeleton 的 avatarFactory 现在提供 makeExchange 与 onHostFault。
makeExchange 从现有唯一 SeqAllocator 分配请求 seq 与紧邻的回复槽位，放入 payload.reply_seq。
浏览器不建序号分配器，只使用已预留槽位；Node 检查请求 ID、会话、trace、轮次、代次、类型和 seq。
传输信封不原样插入编排日志；确认后由 Avatar Adapter 发出本地 avatar.event，避免大段字节进入日志。
预留空位不重用；超时/取消会从投递队列删除原请求，不在下一次连接重播。
浏览器校验命令顺序并去重，拒绝同请求 ID 改内容。健康探测不占命令回执缓存；命令回执上限 1024。

## 首帧、取消与断线

Node 的 present 先检查字节 hash 与当前授权，再发送。浏览器再次核对 hash 并等待 HtmlVideoPresenter 首帧。
Node 收到首帧回执后再次检查当前审核/轮次，才向 ReviewedAvatarAdapter 确认，协调器随后才进入 TTS。
stop 只针对匹配代次，并等待浏览器停止回执；迟到的旧停止不能关闭新画面。

默认 Node 每 100ms 探测一次，浏览器租约为 1000ms；只在 Node 的 isCurrent() 仍有效时续租。
审核撤销通过探测和停止命令传播；存在网络/调度窗口，不声称瞬时撤销或物理实时保证。
即使 TCP 连接仍在但协调器停发消息，浏览器也会在租约失效后自行撤下视频，迟到心跳不能复活过期代次。
浏览器后台节流仍需在实际终端平台验收，不能把租约参数当打断时延 SLA。

宿主关闭、ACK 超时或显示丢失会调用 onHostFault；当前轮次 token 被取消，进入 ERROR，并发布脱敏 avatar.error。
旧轮次的故障不能污染新轮次。取消后仍到达的回执返回 410，不改变已完成交换，也不关闭有效的新播放。
浏览器网络失败会销毁本地播放器；正常语音结束仍等待 reset/停止确认。
停止失败不伪造 cancel_ack；后续恢复需同时重建/恢复宿主和播放器，不能只复位 TurnStateMachine。

## 验证

- `npm test`：107 passed、0 skipped；新增真实 loopback 用例覆盖认证、Origin、第二页面绑定、错误 ACK、
  取消迟到帧、断线、审核撤销、过期命令删除、协调器故障隔离，以及租约到期后迟到心跳拒绝。
- `npm run test:avatar-integration`：原 Node→Python Agent→审核目录→记录型 presenter 回归通过。
- 真实 Chrome 155 + 已有 Playwright，1100×800 与 390×844：真实 Node 协调器→审核目录→本机认证通道→视频首帧。
  首帧为临时合成 WebM，实测 320×180 非零解码帧。
- 浏览器实测正常收口、打断停止确认、旧停止忽略、审核撤销、断线取消当前轮次、以及无新消息时租约失效停止。
  正常流程控制台零错误；主动断线场景的网络失败为预期结果。
- 浏览器截图、脚本和详细报告在 `/tmp/museum-host-qa/`，未写入真实素材或产品目录；临时服务与浏览器均已关闭。

ASR/TTS 仍为 Mock，Chrome 联调的知识回答为显式合成夹具。
真实馆藏/形象、MP4 和其他终端平台、音画同步/AEC、自然交互与现场物理屏幕验收仍未完成。

### 关闭语义补充（2026-10-16）

close() 并发调用共享一次操作，并等待监听端口释放；关闭后 present 立即拒绝，不再创建播放记录。协调器关闭会先请求 reset，再释放此宿主。真实 Chrome 已验证播放中关闭后 video 移除，客户端显示连接关闭。
