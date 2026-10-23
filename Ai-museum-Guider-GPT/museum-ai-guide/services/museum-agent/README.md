# Museum Agent V0.1

Supervisor、规则路由、六个Skill和Response Orchestrator实现。

运行、契约、终端认证、权限及真实设备边界见[AC-051～AC-060](../../docs/AC-051-060.md)。
启动入口：`python -m museum_agent`，业务接口：`POST /v1/respond`。
默认不绑定设备或实时停止sink；执行成功才返回动作回执。

解释编译、问题纠正、相关性和max_duration_ms约束见[AC-061～AC-070](../../docs/AC-061-070.md)。

`POST /v1/respond`现在返回`data`和独立`interaction`；空间绑定、参考播放协议及字幕说明见[AC-071～AC-080](../../docs/AC-071-080.md)。

POI/路线、CompareExhibits、RecommendNext和受限HTTP显示适配器见[AC-081～AC-090](../../docs/AC-081-090.md)。

## UX evaluation opt-in

`create_app(terminals, recorder=ResponseRecorder(EventJournal()))` can record successful
response preparation timings without request/response text. Collection is disabled by default.
The bounded journal has no visitor-facing export route. See [evaluation contracts and limitations](../../docs/AC-091-100.md).

2026-10-21：标准启动入口支持显式`AGENT_ENABLE_CANONICAL=1`，默认关闭，启用时补齐只读桥接所需`context.read`权限；不会开放canonical设备动作。可信会话准备使用`python -m museum_agent.session`，详见[单点位纵向验证](../../docs/pilot-vertical-slice.md)。
