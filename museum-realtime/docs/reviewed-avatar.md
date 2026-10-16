# 2D 素材审核与播放边界（第四批）

2026-10-15。新增 ReviewedClipCatalogue 与 ReviewedAvatarAdapter，保留原 Mock Avatar 默认路径。
本批没有生成或批准任何真实视频；生产目录初始为空，真实解码/显示仍待后续 presenter 接入。

## 目录与内容身份

内部配置契约在 `avatar/clip-catalogue.schema.json`，先定义再实现，不改七份 A 区冻结消息 schema。
条目只有在 rights=cleared、review=approved、labels=verified 且未过期时，才进入动态 approvedClipIds。
review_ref / license_ref 记录人工维护的归档依据，质量、分辨率、帧率、许可与标识本体仍需按 D0 规范验收。

authorize 每次都重新读取目录，核对情绪、视线、机位，限定文件位于固定媒体根目录，
读取有大小上限的普通文件并验证 SHA-256；文件读取后再次检查审核，撤销或替换会优先于旧授权。
返回校验后的 bytes，不让播放器从任意 URL/path 自行取资源。默认单片上限 64MiB，可配置至 256MiB。
目录上限 256KiB，最多 1000 个条目，拒绝重复 clip_id、未知默认项、同 revision 重写及进程内 revision 回退。
原始文件后续被修改不会改变已读出的校验字节；下一次授权将再次验证文件。

HttpAgentAdapter 可注入同一 clipCatalogue，动态读取审核白名单并核对非空 clip 的文件和语义。
配置该目录时不能同时提供静态 allowedClipIds；原静态参数仍保留，不能代替实际播放前授权。
已审核目录路径由服务组装者配置，不能来自请求/Agent 回复。
B 当前仍输出 null clip，播放适配器可从已审核 speaking 默认项选片；默认项缺失时明确拒绝。

## 组装示例

```js
const catalogue = new ReviewedClipCatalogue({
  manifestPath: '/trusted/config/clip-catalogue.json',
  mediaRoot: '/trusted/avatar/clips',
});
const sk = new ConversationSkeleton({
  sessionId: resolverOpenedSessionId,
  agentAdapter: new HttpAgentAdapter({ baseUrl: agentOrigin, apiKey, clipCatalogue: catalogue }),
  avatarFactory: ({ emit, traceId }) => new ReviewedAvatarAdapter({ catalogue, presenter, emit, traceId }),
});
```

presenter 是可信宿主的本地显示接口，Avatar 仍走独立 Adapter，不作为 Agent Tool 直接操作。
本批只提供接口与记录型验证，不内置设备 HTTP、外部命令或自动启用生产播放器。

## presenter 必须满足的接口

- `present({asset, turnId, generation, signal, isCurrent})`：asset 含已校验 bytes、mimeType、clipId、SHA-256、revision。
  每次异步加载/解码后，在提交画面前必须检查 signal 和 isCurrent()，否则不能保证取消后的画面不会提交。
  只有实际显示准备完成才能 resolve，不应把「命令已排队」当显示确认。
- `stop({generation, turnId})`：仅停止指定代次，不得用迟到的旧停止调用关闭新代次。
  resolve 必须代表停止已确认；失败/超时不得伪造 stopped。
- isCurrent() 也检查当前目录审核、有效期、内容身份和语义，因此加载期间撤销审核会阻止提交。
  已提交后的持续播放不由本模块自动轮询撤销；宿主若需即时停用，须监测该 gate 并按代次停止。

适配器接受冻结 avatar-command，绑定会话 trace，检查单调 turn、command_id 去重和复用冲突。
同一轮 stop/reset 后拒绝新的迟到播放；旧 turn 的停止不能影响新 turn。
命令回执最多保留 1024 个，不驱逐已执行回执导致重放；容量耗尽需重建已关闭会话的适配器。
set_gaze / set_emotion / set_camera 尚不单独执行，须通过有匹配语义的完整 clip 命令接入。

支持 start_speaking、play_clip、play_idle、play_listening、stop_speaking、reset；
默认 thinking/interrupted 槽位供素材登记，尚未自动绑定五态切换。
stop/reset 会先取消当前代次，再等待宿主确认；默认宿主等待上限 1000ms，可配置 1–10000ms。
此限制用于失败检测，不代表已满足现场打断时延门槛。
停止失败后标记 faulted；仍允许 stop，新的播放须先经显式 reset 成功恢复。

## 编排层变化

ConversationSkeleton 向 Avatar 发送规范的 turn_id，Mock Avatar 保留旧 turnId 内部兼容。
开始播放必须得到 ok，审核/文件/宿主失败会发不含路径和原始错误的 avatar.error，进入 ERROR，不进入 TTS。
TTS 正常结束后现在显式 reset 并等待停止确认，确认后才 turn_complete。
正常收口停止失败进入 ERROR；打断停止失败会保持 USER_BARGE_IN，不发出 cancel_ack。
单独的播放器 stop 故障不得仅恢复 TurnStateMachine 而绕过播放器 reset。

## 验证与限制

`npm test`：91 passed，0 skipped。新增真实临时文件用例覆盖审核/许可/标识/到期、内容篡改、
越界符号链接、非法路径、重复条目、版本回退、语义不一致、重复命令、延迟取消、加载中撤销、
停止超时/恢复，以及 TTS 正常结束的停止确认。

`npm run test:avatar-integration`：Node 协调器 → Python Agent → 审核目录 → 记录型 presenter，
分别验证 CONFIRMED 与 UNKNOWN；撤销后第二轮不产生 TTS，正常收口等待停止确认。
报告见 `evaluation/reviewed-avatar-http.json`，测试字节不是可解码视频，不能据此声称真实显示或观感达标。
现有 `npm run test:agent-integration` 继续覆盖原 Mock Avatar 联调。

真实成片、容器与编码探测、宿主解码播放器、口型/AEC、字幕/五态切换和现场验收仍未完成。
空的真实目录仍然拒绝开始播放，不会回退到身份参考图或测试字节。
