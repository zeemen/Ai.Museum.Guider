# 会话恢复与关闭

2026-10-16：ConversationSkeleton 提供 recover() 与 close()，不改变七份冻结契约。

## 恢复

recover() 适用于 ERROR、AI_INTERRUPTED、USER_BARGE_IN。先取消旧 token，等待 Avatar reset 确认，再进入 NO_SPEECH。并发调用共享同一个 Promise，复位失败保持原状态；重试使用新 command_id，避免命中失败命令回执。恢复不重放旧问题，也不增加 turn_id；下一次 handleUtterance 才创建新轮次。

恢复期间输入返回 conversation_recovering。断线的 BrowserVideoHost 没有自动重连能力；复位无法确认时应关闭旧会话并创建新的 host/runtime，重新打开新 URL。不得把资源释放当作已确认的物理停播。

## 关闭

close() 立即标记终止并取消所有 token；等待在途恢复结束，然后请求 reset，并在 finally 中调用 Avatar 的可选 close()。重复调用共享同一结果（包括失败结果），关闭后的会话不能恢复或接受输入。迟到 ASR、Agent、TTS 与 host fault 不再发布会话事件或迁移状态。状态属性保留关闭前状态，调用方使用 closed 判断会话是否终止。

ReviewedAvatarAdapter.close() 中止当前播放授权，等待 generation 对应的 stop，再关闭 presenter（close 或 destroy）。即使 stop 失败仍尝试释放资源；失败向调用方传播。自定义 adapter 没有 close() 时，其额外资源由调用方管理。不能取消的第三方 Promise 可能仍在后台结束；关闭保证其结果不会恢复本会话，不保证该 Promise 立即完成。

## 验证

npm test：115 通过，0 跳过，覆盖恢复并发、失败重试、恢复后新轮次、关闭与恢复竞争、迟到 ASR/Agent 丢弃、播放器释放，以及取消监听异常隔离。

npm run test:avatar-integration：Node → Python Agent 的 CONFIRMED / UNKNOWN 场景及已审核字节适配器回归通过。ASR/TTS 仍为 Mock；本批未进行新的浏览器或实体设备验收。

## 浏览器链路补充（2026-10-16）

BrowserVideoHost.close() 在调用时立即禁止新播放，并让重复调用共享同一关闭 Promise；完成后 HTTP 监听端口已释放。在启动监听完成之前关闭也不能留下播放记录或心跳定时器。

Chrome 155 实测通过：合成视频播放中撤销素材授权，协调器进入 ERROR 并移除画面；恢复授权后 recover 只恢复监听，新问题才触发第二轮播放。播放中 close 会移除 video、显示连接关闭、释放端口，旧轮次返回 interrupted。桌面 1100×800 与移动 390×844 验证通过，未发现应用控制台错误；主动关闭连接产生的预期网络错误单独排除。总计 117 项 Node 测试通过，新增并发关闭和启动期间关闭的回归。

## 语音输出停止补充（2026-10-18）

注入真实 TTS 时，interrupt/recover/close 使用共同的输出停止流程，同时请求 Avatar 停止与 TTS.stop，并等待两者确认。声音停止失败不能确认打断成功或重新监听；后续 recover 可以显式重试。TTS 运行异常会进入 ERROR，取消旧 token 并请求声画停止。详见 streaming-tts.md；新增接口使用记录型音频 sink 验证，尚未进行实体播放验收。
