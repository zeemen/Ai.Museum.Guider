# 实时语音交互 + 3D动作表情数字人完整解决方案

结合你此前确定的方向，建议采用：

> **UE5高保真数字人客户端 + 云端实时语音Agent + RAG知识中枢 + 结构化行为指令 + 本地实时动画驱动**

核心原则不是让大模型直接“生成整个人的连续动画”，而是让大模型负责**理解、决策与表演规划**，由UE5负责**确定性、低延迟、可控的动作执行**。

---

## 一、产品目标

数字人应具备六类核心能力：

1. **实时听说**

   * 用户随时开口
   * 支持自然停顿
   * 支持用户打断数字人
   * 支持连续多轮对话
   * 支持噪声环境

2. **知识问答**

   * 基于企业、展馆、课程或专业知识库回答
   * 区分知识问答、闲聊、任务操作
   * 回答可追溯、可更新、可管理

3. **面部表演**

   * 精确口型
   * 眨眼、视线、微表情
   * 喜悦、严肃、疑惑、鼓励等情绪
   * 语音、口型、表情同步

4. **身体动作**

   * 待机、倾听、思考、讲解
   * 指向、挥手、点头、鼓掌
   * 行走、转身、靠近展项
   * 与场景和道具互动

5. **环境交互**

   * 控制大屏、灯光、视频和展项
   * 调用业务系统
   * 切换虚拟场景
   * 引导用户完成任务

6. **人格与记忆**

   * 固定角色身份、语言风格和行为习惯
   * 会话短期记忆
   * 用户长期偏好
   * 不同场景下切换角色状态

---

# 二、总体技术架构

```text
┌─────────────────────────────────────────────┐
│                用户交互终端                  │
│ 麦克风 / 摄像头 / 触摸屏 / 键鼠 / 传感器     │
└──────────────────┬──────────────────────────┘
                   │ WebRTC音频 + DataChannel
                   ▼
┌─────────────────────────────────────────────┐
│              实时会话接入层                  │
│ AEC / 降噪 / AGC / VAD / 断句 / 打断检测     │
│ Session管理 / 鉴权 / 网络抖动处理             │
└──────────────────┬──────────────────────────┘
                   ▼
┌─────────────────────────────────────────────┐
│                AI Agent层                   │
│ 实时语音模型或ASR→LLM→TTS流式管线            │
│ 意图识别 / RAG / 记忆 / 工具调用 / 安全控制   │
└──────────────────┬──────────────────────────┘
                   ▼
┌─────────────────────────────────────────────┐
│             多模态表演导演层                 │
│ 情绪 / 语气 / 视线 / 手势 / 姿态 / 场景动作  │
│ 输出结构化 Performance Command              │
└──────────────────┬──────────────────────────┘
                   │ Protobuf / WebSocket
                   ▼
┌─────────────────────────────────────────────┐
│                 UE5客户端                   │
│ MetaHuman / 面部驱动 / StateTree             │
│ 动画蓝图 / Motion Matching / 场景交互         │
│ 本地音频播放 / 表情动作融合 / 实时渲染        │
└─────────────────────────────────────────────┘
```

---

# 三、推荐的产品形态

## 1. 高保真主版本：UE5本地客户端

适合：

* 展馆数字人
* 政务服务数字人
* 教学数字人
* 企业展厅
* 大屏导览
* PC端虚拟教学场景
* 数字人NPC

建议使用：

* Unreal Engine 5
* MetaHuman或定制角色
* C++处理网络、音频与底层状态
* Blueprint处理内容编排与场景动作
* 本地GPU实时渲染
* 云端运行语音、LLM、RAG和业务逻辑

这种架构将GPU渲染成本放在终端侧，特别适合固定展项和高性能PC部署。

## 2. 浏览器和移动端版本：两种方式

### 方式A：UE Pixel Streaming

UE程序运行在GPU服务器，浏览器接收视频流，并将用户操作返回服务器。Epic官方Pixel Streaming使用WebRTC进行低延迟交互，可将UE内容传送到浏览器和移动设备。([Epic Games Developers][1])

适合：

* 项目演示
* VIP用户
* 远程体验
* 少量高质量并发
* 无需安装客户端的场景

但从其“服务器运行UE实例、终端接收视频”的工作方式可以推断，规模化并发需要较多GPU资源，因此不宜把它作为大众移动产品唯一方案。([Epic Games Developers][2])

### 方式B：轻量3D客户端

使用：

* Unity
* WebGL
* Three.js
* 原生移动3D引擎
* 低面数角色和简化BlendShape

后端Agent、角色人格、知识库、动作协议全部与UE5版本共用，只替换渲染终端。

---

# 四、实时语音系统设计

## 1. 两种语音技术路线

### 路线A：端到端实时语音模型

链路为：

```text
用户语音 → 实时多模态模型 → AI语音
```

优势：

* 延迟低
* 语气自然
* 能理解部分音调、停顿和情绪
* 插话和打断更自然
* 工程链路简单

OpenAI Realtime支持实时文本、音频输入输出、函数调用、WebRTC连接和服务端语音活动检测；官方接口还提供语义断句相关能力。([OpenAI Platform][3])

Gemini Live API支持连续音频、图像和文本流，面向低延迟实时语音与视觉交互，并提供原生音频输出。([Google AI for Developers][4])

适合：

* 开放式聊天
* 英语口语陪练
* 角色扮演
* 情感陪伴
* 游戏NPC
* 对知识精确性要求不极端的交互

### 路线B：流式ASR → LLM → 流式TTS

```text
音频流
  ↓
流式ASR
  ↓
部分文本
  ↓
LLM + RAG + 工具调用
  ↓
分句文本流
  ↓
流式TTS
  ↓
音频 + 时间戳 + 表情数据
```

优势：

* 每一环可替换
* 知识问答更容易审核
* 可以保存完整转写
* 可做敏感词、事实校验
* 语音角色更容易固定
* 更适合复杂RAG和业务系统

LiveKit官方文档也将语音Agent分为实时语音模型和专业化的STT—LLM—TTS管线，并提供轮次检测、打断处理和多供应商插件。([LiveKit Docs][5])

适合：

* 展馆专业讲解
* 教学辅导
* 政务咨询
* 医疗或企业知识服务
* 需要完整审计记录的系统
* 有大量工具调用的业务Agent

## 2. 推荐：双通道路由

生产系统不应只选其中一种，而应建立语音路由器：

```text
闲聊、角色扮演、口语交流
       → 端到端实时语音模型

专业知识、教学、业务办理
       → ASR + LLM/RAG + TTS

复杂任务、长推理
       → 快速口头反馈
       → 后台调用深度模型
       → 再流式播报结果
```

例如用户问：

* “你好，你叫什么名字？”走实时语音通道。
* “介绍一下这个展区的核心内容。”走RAG通道。
* “帮我查询今天的预约记录。”走工具调用通道。
* “比较三种方案并给出理由。”转入深度推理通道。

---

# 五、低延迟语音交互链路

## 1. 通信协议

建议采用：

### 用户端到实时会话层

* **WebRTC传输音频**
* WebRTC DataChannel传递实时控制事件
* Opus音频编码
* TURN处理复杂网络环境
* 服务器签发短期会话令牌

WebRTC支持浏览器及原生客户端的实时音频、视频和数据传输，是实时语音链路的基础开放标准。([WebRTC][6])

### 云端到UE5

推荐：

* WebSocket长连接
* Protobuf二进制消息
* 心跳和断线重连
* 每条消息携带`session_id`
* 每次回答携带`response_id`
* 每个音频块携带时间戳
* 重要场景操作要求ACK确认

不建议持续通过JSON发送高频面部曲线。JSON适合低频控制指令，高频动画数据应使用Protobuf或定长二进制格式。

## 2. 设计延迟指标

建议将系统目标设为：

| 环节        |       建议目标 |
| --------- | ---------: |
| 用户开口检测    |   50—120ms |
| 用户结束说话判断  |  200—500ms |
| 首个文本Token |  150—400ms |
| 首个语音包     | 700—1200ms |
| 用户打断响应    |  150—300ms |
| 音频与口型误差   |     小于50ms |
| 动作启动延迟    |  100—300ms |
| 情绪切换时间    |  200—500ms |

这些是产品设计目标，不应只看模型公布的单项速度。真正体验取决于：

* 音频是否全程流式
* 是否提前生成
* 断句是否准确
* TTS是否按短句启动
* 数字人是否在等待期间有自然反馈

---

# 六、轮次判断与用户打断

实时数字人体验最容易失败的不是大模型能力，而是：

* 用户还没说完，数字人就抢答
* 用户已经说完，数字人迟迟不回应
* 数字人说话时用户无法插话
* “嗯”“对”“继续”被误判为打断
* 环境噪声导致播报停止

传统VAD只判断有没有声音，而语义轮次检测还会判断用户是否真正完成表达。LiveKit将轮次检测、插话、预生成和噪声处理列为实时语音Agent的关键环节。([LiveKit Docs][7])

建议设计以下状态：

```text
IDLE         空闲
LISTENING    正在倾听
THINKING     正在理解
PREPARING    准备回答
SPEAKING     正在播报
INTERRUPTED  被用户打断
ACTING       执行动作或工具
ERROR        异常恢复
```

## 打断逻辑

用户有效打断后，系统必须同时执行：

1. 停止TTS继续生成。
2. 清空尚未播放的音频缓冲。
3. 停止当前口型曲线。
4. 当前手势平滑退出。
5. 数字人转入倾听姿态。
6. 保存已播报到哪个字或时间点。
7. 将“数字人被打断”写入会话上下文。
8. 根据用户新内容重新响应。

不能只停止声音而让人物继续做原来的动作。

---

# 七、3D数字人面部驱动方案

## 1. 推荐技术路线

### 主方案：MetaHuman音频驱动

Epic的MetaHuman实时动画能力可以从单目摄像头、支持设备或音频源实时驱动数字人；其Audio Driven Animation可以将音频转换为面部动画。([Epic Games Developers][8])

优点：

* 与MetaHuman原生兼容
* UE内部链路短
* 部署简单
* 适合高保真数字人
* 能处理头部运动、眨眼和一定程度的情绪

### 增强方案：NVIDIA Audio2Face-3D

Audio2Face-3D可以从音频生成3D面部动画及情绪表情，ACE Unreal插件可以同步接收音频与动画曲线，并在动画蓝图中应用。([NVIDIA Docs][9])

适合：

* 定制非MetaHuman角色
* 需要更明显的语音情绪驱动
* NVIDIA GPU本地部署
* 面部系统需要独立微服务

## 2. 面部动画必须分层

不要让一个面部模型同时完全控制所有曲线，推荐分为：

```text
基础待机层
├── 呼吸
├── 眨眼
├── 微弱眼球运动
└── 面部肌肉轻微变化

语音口型层
├── 嘴唇
├── 下颌
├── 舌位近似
└── 语音重音

情绪表情层
├── 眉毛
├── 眼睑
├── 面颊
├── 嘴角
└── 鼻部

注视层
├── 眼球目标
├── 头部朝向
└── 上半身朝向
```

最终融合示意：

```text
FinalFace =
LipSync × MouthMask
+ Emotion × EmotionMask
+ Gaze × EyeMask
+ Blink
+ IdleMicroExpression
```

这样可以避免：

* 说话时笑容消失
* 情绪把口型覆盖
* 眼睛长时间不眨
* 口型准确但面部僵硬
* 头部完全不动

## 3. 表情体系

建议定义标准情绪标签：

* neutral
* friendly
* happy
* excited
* serious
* concerned
* encouraging
* thinking
* surprised
* apologetic

每种情绪包含：

```text
情绪强度：0.0—1.0
进入时间：200—500ms
保持时间
退出时间
面部曲线权重
头部姿态偏移
语速
音高
手势倾向
```

不要让大模型直接输出几十个BlendShape数值，而应输出：

```json
{
  "emotion": "encouraging",
  "intensity": 0.65
}
```

UE5再将其映射为已调试好的面部Pose。

---

# 八、身体动作系统

## 1. 不建议大模型逐帧生成动作

实时逐帧生成3D动作存在：

* 延迟不稳定
* 动作不可预测
* 容易穿模
* 缺乏动作连续性
* 难以进行艺术指导
* 运行成本高
* 无法保证展馆和教学场景中的庄重性

推荐方案是：

> **动作资产库 + 行为状态机 + 程序化注视 + 必要时生成式动作补充**

## 2. 动作分级

### 一级：状态动作

* Idle
* Listening
* Thinking
* Speaking
* Waiting
* Walking
* Operating
* Interrupted

### 二级：语义手势

* OpenPalm
* PointLeft
* PointRight
* PointScreen
* CountOne
* CountTwo
* Emphasize
* Nod
* ShakeHead
* Welcome
* Applause
* Encourage

### 三级：场景动作

* WalkToExhibit
* LookAtScreen
* PressButton
* PickUpObject
* OpenDoor
* StartVideo
* GuideVisitor
* SitDown
* WriteOnBoard

## 3. UE5实现

推荐组合：

* **StateTree：管理人物高层状态**
* Animation Blueprint：管理动作融合
* Montage：执行明确手势
* Layered Blend Per Bone：上下半身分层
* Control Rig：手、头、眼和道具对齐
* IK Rig：手部接触和脚底适配
* Motion Matching：行走、转身、停止
* Smart Objects：与展项、座椅、设备互动

UE的StateTree结合了行为树选择逻辑和状态机的状态、转换机制，适合组织数字人的倾听、思考、说话和行动状态。([Epic Games Developers][10])

Motion Matching通过Pose Search数据库根据轨迹和当前姿态选择合适动画，适合自然行走、转身和停止。([Epic Games Developers][11])

---

# 九、多模态“表演导演”系统

这是整套产品最重要的中间层。

大模型不能只输出回答文本，而应同时输出：

* 说什么
* 怎么说
* 什么情绪
* 看向哪里
* 做什么动作
* 是否操作场景
* 动作发生在语音的哪个位置

## 推荐数据结构

```json
{
  "response_id": "rsp_20260721_001",
  "speech": {
    "text": "欢迎来到智慧展厅，请看我右侧的大屏。",
    "voice_style": "warm_professional",
    "speed": 0.95,
    "volume": 0.9
  },
  "performance": {
    "emotion": "friendly",
    "emotion_intensity": 0.65,
    "posture": "standing_relaxed",
    "gaze_target": "visitor",
    "gesture_sequence": [
      {
        "gesture": "welcome",
        "start_anchor": "speech_start",
        "offset_ms": 100
      },
      {
        "gesture": "point_right",
        "start_anchor": "word",
        "anchor_text": "右侧",
        "offset_ms": -100
      }
    ]
  },
  "scene_actions": [
    {
      "tool": "screen.play",
      "target": "main_led",
      "content_id": "intro_video_01",
      "trigger_anchor": "speech_end"
    }
  ],
  "interruptible": true
}
```

## 需要三层约束

### 第一层：大模型输出意图

```json
{
  "gesture_intent": "point_to_referenced_object"
}
```

### 第二层：导演系统选择动作

```text
目标在人物右侧
→ 选择 PointRight_Standing_A
→ 校验当前姿态
→ 校验右手是否正在占用
```

### 第三层：UE5最终执行

```text
播放Montage
→ Control Rig校正手指方向
→ 头部转向目标
→ 眼球提前100ms看向目标
```

这比让LLM直接指定动画文件名更可靠。

---

# 十、语音、口型与动作同步

## 1. 建立统一时间轴

所有实时事件必须使用同一套时钟：

```text
session_time_ms
response_start_time
audio_pts
animation_pts
scene_action_pts
```

每个音频块包含：

```json
{
  "response_id": "rsp_001",
  "sequence": 12,
  "pts_ms": 480,
  "duration_ms": 40
}
```

每个表情或动作事件也使用相同时间基准。

## 2. 客户端缓冲

建议在UE客户端建立小型抖动缓冲区：

* 音频先缓存少量数据
* 面部曲线与音频同时进入
* 根据PTS统一播放
* 网络抖动时优先保证连续性
* 超时数据直接丢弃，不追赶播放

## 3. 语义锚点

动作不应只按固定秒数触发，应支持：

* `speech_start`
* `speech_end`
* `sentence_start`
* `sentence_end`
* `word`
* `bookmark`
* `tool_completed`

一些TTS系统可返回Viseme、Bookmark或时间偏移事件，用于同步口型和动作；SSML也可嵌入停顿、风格及书签事件。([Microsoft Learn][12])

---

# 十一、AI Agent与知识系统

## 1. Agent核心模块

```text
角色人格Agent
├── 身份
├── 语言风格
├── 情绪边界
└── 行为规范

对话Agent
├── 意图识别
├── 对话管理
├── 回答生成
└── 追问策略

知识Agent
├── RAG检索
├── 引用
├── 权限过滤
└── 事实校验

行为导演Agent
├── 情绪
├── 手势
├── 视线
├── 姿态
└── 场景动作

工具Agent
├── 查询系统
├── 播放媒体
├── 控制设备
├── 预约办理
└── 教学工具
```

初期不必拆成多个独立大模型服务。可以是一个编排服务中的多个逻辑模块，以免增加延迟。

## 2. RAG知识结构

建议划分为：

* 角色知识
* 业务知识
* 展陈或课程知识
* 当前场景知识
* 实时数据
* 用户会话记忆
* 用户长期记忆
* 禁止回答内容

检索流程：

```text
用户语音
→ 转写与纠错
→ 意图分类
→ 查询改写
→ 混合检索
→ 重排序
→ 权限过滤
→ 回答生成
→ 事实核验
→ 表演规划
```

## 3. 工具调用

工具应设计得明确、单一、可审核：

```text
get_exhibit_info(exhibit_id)
play_media(screen_id, media_id)
navigate_to(location_id)
query_booking(user_id, date)
start_quiz(question_set_id)
set_light_scene(scene_id)
```

涉及付款、删除、门禁、设备启动等高风险操作时，需要二次确认或业务服务器授权，不能由大模型直接执行。

---

# 十二、推荐技术栈

## UE5客户端

* Unreal Engine 5
* MetaHuman
* C++ + Blueprint
* Animation Blueprint
* StateTree
* Control Rig
* IK Rig
* Motion Matching
* Audio Mixer
* WebSocket客户端
* Protobuf
* 本地缓存和状态恢复

## 实时通信

优先：

* WebRTC
* LiveKit或自建RTC层
* TURN/STUN
* WebRTC DataChannel

内部服务：

* gRPC
* WebSocket
* Protobuf
* NATS或Redis Streams用于非关键异步事件

不要把Kafka放入用户语音的直接实时链路，可用于日志、分析和离线数据管道。

## Agent服务

推荐：

* Python：AI编排、RAG、模型适配
* Go或Node.js：实时会话网关
* FastAPI或gRPC
* Redis：会话和短期状态
* PostgreSQL：业务数据
* pgvector、Qdrant或Milvus：向量检索
* 对象存储：音频、知识文件、动画配置
* OpenTelemetry：链路追踪

## 模型适配层

统一接口：

```text
SpeechProvider
├── start_session()
├── send_audio()
├── cancel_response()
├── get_transcript()
└── stream_audio()

LLMProvider
├── stream_chat()
├── call_tool()
├── structured_output()
└── embed()

AnimationProvider
├── audio_to_face()
├── emotion_to_face()
└── generate_motion()
```

更换语音或LLM供应商时，不修改UE客户端。

---

# 十三、建议的数字人状态机

```text
                         ┌──────────────┐
                         │    IDLE      │
                         └──────┬───────┘
                                │检测到用户
                                ▼
                         ┌──────────────┐
                    ┌───▶│  LISTENING   │
                    │    └──────┬───────┘
                    │           │用户说完
                    │           ▼
                    │    ┌──────────────┐
                    │    │  THINKING    │
                    │    └──────┬───────┘
                    │           │首个响应准备完成
                    │           ▼
                    │    ┌──────────────┐
             用户打断│    │  SPEAKING    │
                    │    └──────┬───────┘
                    │           │需要执行工具
                    │           ▼
                    │    ┌──────────────┐
                    └────│    ACTING    │
                         └──────┬───────┘
                                │完成
                                ▼
                              IDLE
```

每个状态都应配置：

* 面部Pose
* 身体姿态
* 注视规则
* 动画进入和退出方式
* 可否被打断
* 超时策略
* 异常恢复策略

---

# 十四、成本控制策略

## 1. 分级模型路由

```text
简单寒暄
→ 小型实时模型

专业问答
→ 快速模型 + RAG

复杂规划
→ 高能力推理模型

固定讲解
→ 预生成音频与动画

设备命令
→ 规则系统或小模型
```

## 2. 不重复生成固定内容

展馆导览、课程开场、常用提示等内容：

* 提前生成语音
* 提前生成面部曲线
* 提前标注动作锚点
* 本地缓存
* 只有用户个性化部分实时生成

## 3. 本地承担动画和渲染

云端只传：

* 音频
* 文本
* 情绪标签
* 动作指令
* 少量高频面部曲线

不传完整3D画面，可以显著降低云端GPU渲染压力。

## 4. 语音回答长度控制

数字人不适合一次讲几百字。推荐：

* 首轮回答20—60字
* 给出核心结论
* 用户要求后再展开
* 长内容分段播报
* 每段之间允许插话

这既降低成本，也更符合口语交互习惯。

---

# 十五、后台运营管理系统

必须配套一个数字人运营平台。

## 角色管理

* 角色名称
* 身份背景
* 人格设定
* 禁止事项
* 语音角色
* 表情风格
* 动作风格

## 知识管理

* 文件上传
* 知识切片
* 生效范围
* 版本管理
* 失效时间
* 权限管理
* 回答引用检查

## 表演管理

* 动作库
* 表情库
* 情绪映射
* 语义动作规则
* 场景行为模板
* 动作优先级
* 冲突规则

## 数据分析

* 对话次数
* 平均交互时长
* 首音延迟
* 打断率
* ASR错误率
* 无答案率
* 知识命中率
* 工具调用成功率
* 音画不同步率
* 用户满意度

---

# 十六、实施路线

## 第一阶段：可交互原型

完成：

* 一个MetaHuman角色
* 麦克风输入
* 实时语音问答
* 流式语音播放
* 基础口型
* 待机、倾听、思考、说话四状态
* 用户打断
* 10个基础动作

目标是先验证“对话是否自然”，而不是先做复杂场景。

## 第二阶段：专业数字人

增加：

* RAG知识库
* 结构化表演指令
* 情绪表情
* 注视系统
* 30—50个语义动作
* 屏幕和展项控制
* 后台内容管理
* 全链路日志

## 第三阶段：场景型数字人

增加：

* 行走与转身
* Motion Matching
* 道具互动
* 多场景切换
* 多Agent任务
* 用户身份和长期记忆
* 摄像头视觉理解
* 多人识别和轮流交流

## 第四阶段：平台化

形成：

* 多角色
* 多项目
* 多知识库
* 多模型供应商
* 多终端
* 动作模板市场
* 数字人角色编辑器
* 场景编排器
* SaaS与私有化部署

---

# 十七、最终推荐方案

针对你的使用方向，最合适的落地组合是：

## 高保真终端

```text
UE5 + MetaHuman + 本地RTX显卡
```

## 语音交互

```text
WebRTC全双工音频
+ 语义轮次检测
+ 用户打断
+ 双通道语音路由
```

## AI大脑

```text
实时语音模型
+ 专业ASR/LLM/TTS链路
+ RAG
+ Tool Calling
+ 会话记忆
```

## 面部系统

```text
MetaHuman Audio Driven Animation为主
NVIDIA Audio2Face-3D作为增强或定制角色方案
```

## 身体动作

```text
StateTree
+ 动作资产库
+ Animation Blueprint
+ Control Rig
+ Motion Matching
```

## 核心中间层

```text
Multimodal Performance Director
多模态表演导演系统
```

## 通信

```text
用户音频：WebRTC
控制事件：DataChannel
云端到UE：WebSocket + Protobuf
内部服务：gRPC
```

最关键的产品壁垒不是数字人的建模，也不是单独选择哪一个大模型，而是建立一套：

> **“语言理解—知识检索—情绪判断—动作规划—面部表演—场景执行—用户打断”统一协同的实时表演操作系统。**

这套系统建成后，可以复用于展馆讲解、虚拟教师、英语NPC、政务客服、企业前台、虚拟主播和游戏角色等不同产品。

[1]: https://dev.epicgames.com/documentation/unreal-engine/pixel-streaming-in-unreal-engine?utm_source=chatgpt.com "Pixel Streaming in Unreal Engine"
[2]: https://dev.epicgames.com/documentation/unreal-engine/getting-started-with-pixel-streaming-in-unreal-engine?utm_source=chatgpt.com "Getting Started with Pixel Streaming in Unreal Engine"
[3]: https://platform.openai.com/docs/api-reference/realtime?lang=javascript&utm_source=chatgpt.com "Realtime | OpenAI API Reference"
[4]: https://ai.google.dev/gemini-api/docs/live-api?utm_source=chatgpt.com "Gemini Live API overview - Google AI for Developers"
[5]: https://docs.livekit.io/agents/?utm_source=chatgpt.com "Introduction | LiveKit Documentation"
[6]: https://webrtc.org/?utm_source=chatgpt.com "WebRTC"
[7]: https://docs.livekit.io/agents/logic/turns/?utm_source=chatgpt.com "Turns overview"
[8]: https://dev.epicgames.com/documentation/metahuman/realtime-animation-for-metahumans-in-unreal-engine?utm_source=chatgpt.com "Real-Time Animation for MetaHumans in Unreal Engine"
[9]: https://docs.nvidia.com/ace/ace-unreal-plugin/2.4/ace-unreal-plugin-animation.html?utm_source=chatgpt.com "Project Setup For Character Animation (required ..."
[10]: https://dev.epicgames.com/documentation/unreal-engine/state-tree-in-unreal-engine?utm_source=chatgpt.com "State Tree in Unreal Engine"
[11]: https://dev.epicgames.com/documentation/unreal-engine/motion-matching-in-unreal-engine?utm_source=chatgpt.com "Motion Matching in Unreal Engine"
[12]: https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-synthesis-markup-voice?utm_source=chatgpt.com "Customize voice and sound with SSML"
