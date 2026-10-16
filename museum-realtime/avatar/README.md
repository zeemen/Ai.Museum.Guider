# 内部 2D 视频素材目录

`clip-catalogue.schema.json` 是本区本地素材配置格式，不属于七份跨进程冻结契约。
`clip-catalogue.json` 初始 clips=[]、五态默认项全部为 null：当前没有可播放视频，不自动赋予审核或许可状态。
实际素材原始登记以仓库上层 [素材台账](../../avatar/素材台账.md) 与 D0 素材规范为依据。
现有身份参考图不能填入视频目录；本目录不生成、批准或替代人工质检。

每个条目登记 clip_id、相对 path、SHA-256、video/mp4 或 video/webm、duration_ms，
以及 rights、review、labels、review_ref、license_ref、valid_until 和 2D 情绪/视线/机位语义。
valid_until 使用 UTC ISO 格式（含毫秒），例如 `2027-01-01T00:00:00.000Z`。
review_ref 与 license_ref 指向已归档的审核/许可依据；不是自动检查或法律结论。
labels=verified 表示维护者已核对素材标识，不代表本模块能自行识别视频中的标识。

可信维护者按审定结果更新目录，每次语义变更递增 revision；建议同文件系统临时文件+原子替换。
进程内拒绝 revision 回退和同 revision 内容重写；这不等于跨重启的签名或回退防护。
审核、许可、标识有任一项未满足或过期即不能播放。相对路径只允许 ASCII 文件/目录名，
禁止绝对路径、URL、反斜杠、百分号与点路径；realpath 逃逸媒体根目录也会拒绝。

素材实际存放于 clips/，通过运行时固定 mediaRoot 配置读取。
播放器只收到校验后的 bytes 与元数据，不收到任意文件路径或 URL。
不得用旧 gesture 名自动填充 clip_id；不得把测试夹具登记为真实已审核成片。

完整组装、presenter 接口和验证边界见 [接入说明](../docs/reviewed-avatar.md)。
