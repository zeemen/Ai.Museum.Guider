# Changelog

## 2026-10-15 · A → B Agent HTTP adapter

- ConversationSkeleton 支持注入 Agent 与可信 Context provider，HTTP 路径不再使用 Demo 展品/访客假设。
- 请求与回复使用完整 A payload；由协调器预留 response seq，统一状态与业务事件 trace。
- 新增固定端点、认证、不跟随重定向、body 上限、超时与取消的 HttpAgentAdapter。
- 校验信封/请求/回复关联及全部语音片段，拒绝旧 3D 字段与未经审核素材。
- 取消及迟到回复不会进入下一轮；修复首音等待中的取消竞态，失败进入可恢复 ERROR。
- 68 项 Node 测试通过；Node→Python loopback 的确认事实/无证据、认证与伪造 context 联调通过。

## 2026-10-15 · 2D 素材审核与播放边界

- 增加内部素材目录契约与空初始目录，按审核/许可/标识/有效期、语义、路径及 SHA-256 授权。
- 新增 ReviewedAvatarAdapter，使用规范 avatar-command，按代次取消、去重、拒绝迟到播放并等待停止确认。
- HTTP adapter 支持动态素材目录；编排层可注入 Avatar，并在正常语音结束后确认停止。
- 91 项测试通过；跨区审核目录 + 记录型 presenter 联调通过，未批准真实成片或宣称解码/现场验收。

## 2026-10-15 · HTML 视频宿主与真实解码验证

- 新增 HtmlVideoPresenter：校验已授权字节哈希，等待实际首帧后确认，停止时释放视频与 Blob URL。
- 以代次隔离取消/旧停止，并在持续播放时监测审核失效及解码错误。
- 98 项自动化测试通过；真实 Chrome 的桌面/手机尺寸解码与交互验证通过，控制台零错误。
- 临时 WebM 测试素材未登记为真实视频；正式跨进程桥接、真实形象和现场验收待完成。
