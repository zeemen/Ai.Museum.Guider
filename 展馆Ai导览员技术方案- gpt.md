# 博物馆 AI 数字导览员技术架构 V1.0

**版本：V1.0**  
**日期：2026年10月**  
**产品定位：面向博物馆、纪念馆、科技馆、专题馆、文旅展馆等线下公共文化空间的实时 AI 数字导览与智能讲解系统**

---

# 一、项目定义

## 1.1 产品目标

本产品不是传统意义上的“数字人讲解视频”，也不是给 ChatGPT 套一个数字人外壳，而是构建一个真正理解：

- 当前展览；
- 当前空间；
- 当前展品；
- 当前观众；
- 当前对话上下文；
- 当前参观进程；

的 **博物馆 AI 数字导览员 Museum AI Guide**。

最终形成：

> **“能看、能听、能说、能理解空间、能理解展品、能连续对话、能主动导览”的 AI 馆员。**

---

# 二、产品核心能力定义

完整系统应具备八项核心能力。

## 2.1 看见观众

系统可以通过摄像头、人体检测、距离传感器等方式判断：

- 是否有人靠近；
- 是否有人正在观看；
- 单人还是多人；
- 是否已经离开；
- 是否需要主动开始讲解。

原则上不默认进行人脸身份识别。

系统关注的是：

> **“有人来了没有、观众是否还在、观众大概处于什么互动状态。”**

---

## 2.2 听懂观众

支持：

- 普通话；
- 英语；
- 多语言扩展；
- 方言扩展；
- 儿童语音；
- 老年人语音；
- 连续对话；
- 插话；
- 打断；
- 停顿判断；
- 馆内噪声环境。

核心流程：

```text
麦克风阵列
↓
降噪
↓
VAD 语音活动检测
↓
ASR
↓
语义理解
↓
Turn Detection
↓
确认观众是否已经表达完成
```

---

# 三、总体技术架构

整体架构建议采用：

> **“终端层 + 实时交互层 + Museum Agent 层 + 知识中台层 + AI模型层 + 数字人表现层 + 管理运营层”**

七层架构。

---

## 3.1 总体架构图

```text
┌─────────────────────────────────────┐
│            观众 / Visitor           │
│                                     │
│  说话 / 触摸 / 扫码 / 观看 / 移动   │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│        Layer 1 终端与感知层          │
│                                     │
│ 麦克风阵列 │ 摄像头 │ 触摸屏        │
│ NFC │ RFID │ 二维码 │ BLE/UWB       │
│ 人体检测 │ 环境传感器               │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│        Layer 2 实时交互层            │
│                                     │
│ VAD │ ASR │ Turn Detection          │
│ WebRTC │ Session │ Interrupt        │
│ Audio Stream │ Subtitle Stream      │
│                                     │
│ 推荐：LiveKit Agents / sherpa-onnx   │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│ Layer 3 Museum Guide Agent Engine   │
│        ★ 产品核心 IP ★              │
│                                     │
│ Visitor Context                     │
│ Exhibit Context                     │
│ Space Context                       │
│ Conversation Memory                 │
│ Intent Router                       │
│ Explanation Planner                 │
│ Tour Planner                        │
│ Tool Calling                        │
│ Safety Guard                        │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│        Layer 4 Museum AI 中台        │
│                                     │
│ Museum RAG                          │
│ 藏品知识库                           │
│ 展览知识库                           │
│ 人物/历史知识库                      │
│ 知识图谱                             │
│ 多媒体资源库                         │
│ 讲解策略库                           │
│                                     │
│ 推荐：RAGFlow + PostgreSQL + Vector  │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│         Layer 5 AI 模型层            │
│                                     │
│ LLM                                 │
│ Vision LLM                          │
│ Embedding                           │
│ Reranker                            │
│ ASR                                 │
│ TTS                                 │
│                                     │
│ Qwen / DeepSeek / GPT / 本地模型     │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│         Layer 6 数字人表现层          │
│                                     │
│ TTS                                 │
│ Lip Sync                            │
│ Face Animation                      │
│ Gesture                             │
│ Emotion                             │
│ Avatar Rendering                    │
│                                     │
│ MuseTalk / OpenTalking / UE5         │
└────────────────┬────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────┐
│         Layer 7 管理运营平台          │
│                                     │
│ 内容管理 │ 知识库管理 │ 导览配置      │
│ 角色管理 │ 日志 │ 数据分析            │
│ 设备管理 │ AI质量评估 │ OTA            │
└─────────────────────────────────────┘
```

---

# 四、核心产品：Museum Guide Agent Engine

这是整个项目最应该自主研发的部分。

OpenTalking、MuseTalk、LiveKit、RAGFlow 都可以替换，但：

> **Museum Guide Agent Engine 不应该依赖某一个具体模型。**

它是产品真正的“大脑”。

---

# 五、Museum Agent Context 模型

传统 AI 助手通常只有：

```text
用户问题
+
历史聊天记录
```

博物馆 AI 必须增加至少四类 Context。

最终一次回答的输入应为：

```text
Question
+
Visitor Context
+
Exhibit Context
+
Space Context
+
Tour Context
+
Conversation Context
+
Museum Knowledge
```

---

# 六、Visitor Context——观众上下文

用于判断“应该怎么讲”。

示例：

```json
{
  "visitor_type": "family",
  "estimated_age_group": "child",
  "language": "zh-CN",
  "interest": ["dinosaur", "fossil"],
  "knowledge_level": "beginner",
  "visit_duration": 25,
  "preferred_style": "storytelling"
}
```

系统不需要知道这个人是谁。

只需要知道：

> **“面对什么样的观众。”**

---

# 七、Exhibit Context——展品上下文

这是区别通用 Chatbot 和博物馆 AI 的关键。

例如：

```json
{
  "museum": "安徽地质博物馆",
  "gallery": "古生物展厅",
  "zone": "鱼龙展区",
  "exhibit_id": "FISHDRAGON_001",
  "name": "巢湖龙化石",
  "period": "三叠纪",
  "current_distance": 2.8
}
```

因此观众可以直接问：

> “它为什么长成这样？”

而不用说：

> “请问眼前编号 FISHDRAGON_001 的巢湖龙为什么……”

系统知道：

**“它”就是当前展品。**

---

# 八、Space Context——空间上下文

AI 必须知道展馆空间结构。

定义：

```text
Museum
 └─ Floor
     └─ Gallery
         └─ Zone
             └─ Exhibit
```

例如：

```text
1F
│
├── 序厅
│
├── 地球厅
│
├── 生命演化厅
│   │
│   ├── 寒武纪
│   ├── 三叠纪
│   └── 恐龙时代
│
└── 临展厅
```

系统可以回答：

> “恐龙在哪？”

不是回答百科知识。

而是：

> “从这里向前约20米，在下一展区入口右侧。”

这时 AI 从：

**知识问答系统**

升级成为：

**空间导览系统。**

---

# 九、Tour Context——参观上下文

记录当前参观进度。

例如：

```text
已参观：
A01
A02
A03

当前位置：
B01

预计剩余参观时间：
35min

兴趣：
恐龙
化石形成
灭绝

跳过：
矿物展区
```

AI 可以主动说：

> “如果您对生物演化感兴趣，我建议下一站去看前方的海百合化石，大约需要3分钟。”

这是未来产品非常重要的体验。

---

# 十、Museum RAG 知识中台

建议采用：

> **RAGFlow + PostgreSQL + Vector Database + Knowledge Graph**

RAGFlow 当前仍保持非常活跃的开源开发，已经把 RAG 和 Agent 能力结合为一套较完整的上下文层，可作为博物馆知识中台的基础框架。

---

# 十一、博物馆知识体系

知识库不要简单设计成：

> “上传 PDF”

而应该建立 **Museum Knowledge Ontology**。

---

## 11.1 一级知识对象

至少包括：

```text
Museum
Exhibition
Gallery
Zone
Exhibit
Collection
Person
Event
Place
Period
Species
Material
Technique
Concept
Story
Research
Education
Media
FAQ
```

---

# 十二、藏品知识节点模型

每一件重点展品建立独立 Entity。

例如：

```text
Exhibit_ID

基础信息
├─ 名称
├─ 年代
├─ 地点
├─ 材质
├─ 尺寸
└─ 来源

学术信息
├─ 分类
├─ 特征
├─ 价值
├─ 研究
└─ 学术争议

叙事信息
├─ 为什么重要
├─ 有什么特别
├─ 背后的故事
├─ 与今天有什么关系
└─ 可以联想到什么

关联
├─ 人物
├─ 地点
├─ 时代
├─ 事件
├─ 其他藏品
└─ 当前展览
```

---

# 十三、讲解知识与学术知识分离

这是一个非常重要的产品原则。

数据库里“知道什么”和“怎么讲”应该分开。

例如：

### Knowledge

```text
三叠纪距今约2.52亿年至2.01亿年。
```

### Explanation Strategy

儿童：

> “如果把地球46亿年历史压缩成一天……”

成人：

> “三叠纪处于二叠纪大灭绝之后……”

专家：

> “从地层与系统演化角度……”

同一个知识点应该生成不同讲解方式。

---

# 十四、Explanation Planner——讲解策略引擎

建议设计 5 个基础级别：

```text
L1 儿童
L2 青少年
L3 普通成人
L4 深度爱好者
L5 专业研究
```

同时加入讲解风格：

```text
故事型
知识型
探索型
幽默型
亲子型
研学型
专家型
```

最终形成：

```text
内容
×
年龄
×
知识水平
×
时间
×
兴趣
```

动态生成讲解。

---

# 十五、“一句话—1分钟—3分钟—深度问答”机制

所有重点展品建议自动生成四级内容：

### Level A

10～20秒：

> 一句话告诉我这是什么。

### Level B

约1分钟：

> 为什么值得看。

### Level C

约3分钟：

> 完整故事。

### Level D

自由问答：

> 深度探索。

这非常适合真实参观场景。

---

# 十六、AI 主动讲解机制

传统系统：

```text
用户问
↓
AI回答
```

Museum AI 应该变成：

```text
观众靠近
↓
感知观众
↓
判断是否需要主动邀请
↓
欢迎
↓
简短介绍
↓
观察观众反应
↓
继续 / 停止 / 深入
```

例如：

> “您现在看到的是本馆非常重要的一件藏品。要不要我用一分钟告诉您它为什么特别？”

远比直接播放3分钟讲解视频自然。

---

# 十七、实时语音系统

建议正式产品采用：

> **LiveKit Agents + 本地/云端 ASR/TTS**

LiveKit Agents 本身就是面向实时语音与视频 AI Agent 的开源框架，可连接自托管 LiveKit 服务，并支持生产环境运行；Agents 框架采用 Apache 2.0。

核心模块：

```text
Audio Capture
↓
AEC
↓
Noise Suppression
↓
VAD
↓
ASR Streaming
↓
Turn Detection
↓
Agent
↓
Streaming LLM
↓
Streaming TTS
↓
Avatar
```

---

# 十八、插话与打断机制

这是数字导览员是否“像真人”的关键。

例如数字人正在说：

> “这件文物出土于……”

观众突然问：

> “等一下，它是真的吗？”

系统必须：

```text
检测到用户开始讲话
↓
TTS 停止
↓
视频语音停止
↓
保留已经输出内容
↓
识别新问题
↓
回答新问题
```

不能：

> 继续说完原来的一分钟讲解。

---

# 十九、延迟指标

MVP 可以接受：

```text
1.5～3秒
```

正式商业版建议：

```text
语音结束
↓
300～500ms 判断
↓
500～900ms 首Token
↓
200～500ms TTS首包
↓
数字人开始讲话
```

目标：

> **1.2～1.8秒开始回答。**

优秀目标：

> **<1秒产生语音反馈。**

---

# 二十、ASR 路线

提供三种模式。

### 云端模式

适用于快速部署：

- 阿里云；
- 腾讯云；
- 火山；
- Azure；
- OpenAI兼容服务。

---

### 本地模式

推荐：

**sherpa-onnx**

其设计目标之一就是设备本地处理，无需联网，并支持 Linux、Windows、macOS、嵌入式、Android、iOS 等多种环境，适合馆内边缘节点。

适用于：

- 政府客户；
- 内网；
- 涉密或数据敏感项目；
- 网络条件较差的展馆。

---

# 二十一、TTS 语音系统

优先测试：

> **CosyVoice**

主要考虑：

- 中文自然度；
- 流式输出；
- 多语言；
- 方言；
- 声音克隆；
- 角色化声音。

官方项目提供推理、训练和服务化部署路径，包括 gRPC / FastAPI 方式。

未来可以建立：

```text
AI馆员声音
历史人物声音
科学家声音
儿童IP声音
地方文化角色声音
```

---

# 二十二、数字人表现层

建议分三级产品。

---

## A级：标准 AI 数字馆员

技术：

```text
MuseTalk
+
OpenTalking
```

适用于：

- 55寸竖屏；
- 65寸竖屏；
- 75寸显示器；
- 触摸一体机。

优势：

- 成本低；
- 部署快；
- 维护简单。

---

## B级：高质量 2D/2.5D 数字人

增加：

```text
动作状态
情绪
表情
视线
待机动画
手势视频
```

让人物不仅“嘴动”。

---

## C级：UE5 MetaHuman

适用于：

- 高端博物馆；
- 旗舰馆；
- 大屏；
- 沉浸式空间；
- 数字历史人物。

系统：

```text
Agent
↓
Emotion
↓
Gesture
↓
Speech
↓
MetaHuman
```

这部分可以继续沿用你们现有 UE5 MetaHuman 技术积累。

---

# 二十三、OpenTalking 在项目中的角色

建议：

> **作为第一版数字人交互 Orchestrator。**

OpenTalking 当前提供了比较完整的实时数字人链路，包括 Session、STT、LLM、TTS、字幕事件、WebRTC、知识库和可插拔数字人后端，也支持私有部署。

其 Mock 模式甚至可以在没有 GPU 和数字人模型权重的情况下先验证：

```text
ASR
↓
LLM
↓
TTS
↓
字幕
↓
WebRTC
```

然后再接真实数字人模型。

因此非常适合 MVP 阶段。

---

# 二十四、MuseTalk 的角色

MuseTalk 不作为业务中台。

仅负责：

> **Audio → Lip Sync Video**

当前官方代码库包含实时推理路径，可独立作为数字人口型引擎。

架构上必须保持：

```text
Museum Agent
        │
        ▼
      TTS
        │
        ▼
Avatar Adapter
        │
 ┌──────┼─────────┐
 │      │         │
MuseTalk UE5     第三方SDK
```

以后换数字人，不影响整个 AI 系统。

---

# 二十五、展品自动识别

第二阶段加入 Vision AI。

观众可以：

> 对着展品问：“这是什么？”

系统：

```text
Camera
↓
Object Detection
↓
Image Embedding
↓
Collection Matching
↓
Exhibit ID
↓
加载 Exhibit Context
```

建议优先使用：

> **“限定馆内藏品库检索”**

而不是让视觉大模型自由猜。

---

# 二十六、空间定位体系

建议按项目预算提供四档。

### Level 1

二维码。

成本最低。

---

### Level 2

NFC。

用户主动触碰。

---

### Level 3

BLE Beacon。

实现展区级定位。

---

### Level 4

UWB。

实现高精度定位。

旗舰馆可使用。

---

# 二十七、AI 导览路线引擎

输入：

```text
当前位置
+
可用时间
+
观众类型
+
兴趣
+
拥挤程度
+
已参观展品
```

输出：

```text
Recommended Route
```

例如：

> “如果只有30分钟，我建议您重点看5件展品。”

或者：

> “带孩子的话，可以跳过前面的学术资料区，直接去后面的恐龙互动展区。”

---

# 二十八、Tool Calling

Museum Agent 不应该只会聊天。

应具备工具调用能力：

```text
get_exhibit()
get_route()
get_location()
get_gallery()
get_next_exhibit()
get_event()
get_service()
get_restroom()
get_exit()
get_accessibility()
get_shop()
```

例如：

> “卫生间在哪里？”

不是 RAG。

而是：

```text
Intent = Facility
↓
get_location(restroom)
↓
导航
```

---

# 二十九、Museum Tool Registry

建议建立统一工具层：

```text
Museum Tools
│
├── Collection API
├── Exhibit API
├── Map API
├── Navigation API
├── Event API
├── Ticket API
├── CMS API
├── Facility API
└── IoT API
```

让 AI 真正连接整个智慧博物馆系统。

---

# 三十、LLM Router

正式产品不要绑定一个大模型。

建立：

> **LLM Router**

支持：

```text
Qwen
DeepSeek
GPT
Claude
Gemini
本地模型
```

按不同任务路由。

例如：

简单 FAQ：

```text
小模型
```

复杂历史解释：

```text
大模型
```

视觉识别：

```text
Vision Model
```

敏感场景：

```text
本地模型
```

---

# 三十一、模型成本优化

建议采用：

```text
Intent Classification
       ↓
Complexity Scoring
       ↓
Model Router
```

避免所有问题都调用最高成本模型。

---

# 三十二、管理后台

Museum AI CMS 至少包含：

### Knowledge

```text
文档
藏品
展览
人物
时间
地点
故事
FAQ
```

### Avatar

```text
角色
声音
服装
语言
性格
讲解风格
```

### Guide

```text
路线
推荐
展品
讲解
任务
```

### AI

```text
Prompt
Model
RAG
Agent
Safety
```

### Analytics

```text
提问量
热门问题
热门藏品
停留时间
回答满意度
失败问题
知识缺口
```

---

# 三十三、知识缺口自动发现

这是非常值得做成产品功能的一项。

系统每天自动分析：

```text
无法回答的问题
+
低置信度问题
+
高频追问
```

生成：

> Knowledge Gap Report

例如：

```text
本周观众问了37次：

“为什么恐龙最后灭绝了？”

当前资料不足。
```

然后提示管理员补充资料。

这样形成：

> **不断成长的博物馆 AI 知识库。**

---

# 三十四、安全与内容治理

Museum AI 必须设置：

### Grounded Answer

优先：

```text
Museum Knowledge
```

其次：

```text
Trusted Knowledge
```

最后才允许：

```text
General LLM Knowledge
```

---

## 34.1 回答模式

建议定义：

```text
STRICT
BALANCED
OPEN
```

博物馆默认：

> **STRICT / BALANCED**

避免 AI 自由编造文物信息。

---

# 三十五、置信度机制

每个回答可以内部计算：

```text
Retrieval Confidence
Source Confidence
LLM Confidence
Context Confidence
```

低于阈值：

不胡说。

而回答：

> “关于这个问题，本馆现有资料没有明确结论。如果您愿意，我可以告诉您目前能够确认的信息。”

这比 Hallucination 更专业。

---

# 三十六、来源追溯

所有专业回答后台保存：

```text
Question
Answer
Source Document
Chunk
Exhibit ID
Model
Prompt
Timestamp
```

方便：

- 馆方审核；
- 专家修订；
- 责任追踪。

---

# 三十七、部署架构

产品建议支持三种模式。

---

## 模式 A：Cloud

```text
Museum Terminal
↓
Internet
↓
Cloud AI
```

优点：

便宜、快速。

---

## 模式 B：Hybrid

推荐作为主力商业方案。

```text
Museum Terminal
↓
Museum Edge Server
├─ ASR
├─ Avatar
├─ Cache
│
└─ Cloud
    ├─ LLM
    └─ RAG
```

---

## 模式 C：Private

政府、军队、重要文化机构可用：

```text
Museum LAN
│
├─ LLM
├─ RAG
├─ ASR
├─ TTS
├─ Digital Human
└─ Database
```

完全不出馆。

---

# 三十八、标准终端硬件

MVP 建议配置：

```text
55～65寸 4K屏幕

+
触摸屏

+
4麦克风阵列

+
摄像头

+
扬声器

+
PC
```

---

# 三十九、MVP GPU

建议至少：

```text
RTX 4070 / 5070 级别
```

推荐：

```text
RTX 4080 / 5080
```

高并发服务器：

```text
RTX 5090
RTX 6000
L40S
```

具体选型应以最终数字人模型、并发数与分辨率测试为准。

---

# 四十、第一阶段 MVP

目标：

> **做出一台真正可以和观众自由交流的 AI 数字馆员。**

---

## MVP功能

只做：

```text
1 Digital Human

1 Exhibition

30～50 Exhibits

Chinese

Voice Interaction

RAG

Continuous Conversation

Interrupt

Simple Recommendation
```

不要一开始做：

```text
全馆定位
复杂导航
用户账号
人脸识别
复杂画像
多人同时对话
完整 UE5
```

---

# 四十一、MVP 技术栈

推荐：

```text
Frontend
React / Next.js

Realtime
LiveKit
WebRTC

Backend
Python
FastAPI

Agent
自研 Museum Guide Agent

RAG
RAGFlow

Database
PostgreSQL

Vector
pgvector / Milvus

Cache
Redis

LLM
Qwen / DeepSeek / GPT

ASR
Cloud ASR / sherpa-onnx

TTS
CosyVoice

Avatar
OpenTalking
+
MuseTalk

Deployment
Docker
Docker Compose
```

---

# 四十二、第一阶段研发 Sprint

建议：

## Sprint 0

**1周**

完成：

```text
技术 PoC
```

验证：

```text
Microphone
↓
ASR
↓
LLM
↓
TTS
↓
MuseTalk
↓
Screen
```

---

## Sprint 1

**2周**

完成：

```text
Museum RAG
```

导入：

```text
1个展厅
30～50件展品
```

建立 Exhibit ID。

---

## Sprint 2

**2周**

开发：

```text
Museum Guide Agent V0.1
```

支持：

```text
当前展品
连续对话
上下文
FAQ
讲解
```

---

## Sprint 3

**2周**

完成：

```text
Digital Human
+
WebRTC
+
Interrupt
+
Streaming
```

---

## Sprint 4

**2周**

完成：

```text
Museum CMS
+
日志
+
Analytics
```

---

## Sprint 5

**2周**

现场部署。

测试：

```text
噪声
网络
延迟
儿童
老人
多人
连续运行
```

---

# 四十三、第一版开发周期

合理目标：

> **9～11周形成可现场演示 MVP。**

此时已经不是 Demo 视频。

而是一套真正可以部署到馆内的系统。

---

# 四十四、MVP 验收指标

建议设定：

### 语音识别

安静环境：

> ≥95%

普通馆内噪声：

> ≥90%

---

### 首次响应

目标：

> ≤2秒

---

### 打断

目标：

> ≤500ms

---

### RAG准确率

重点展品：

> ≥95%

---

### Hallucination

核心展品事实：

> 接近 0

---

### 连续运行

至少：

> 8小时。

---

# 四十五、第二阶段产品化

加入：

```text
观众类型判断
多语言
展品视觉识别
BLE定位
路线推荐
亲子模式
儿童模式
专家模式
知识缺口发现
多馆管理
```

形成：

> **Museum AI Guide V2**

---

# 四十六、第三阶段平台化

最终目标不应该是卖：

> “一个数字人。”

而是：

# Museum AI OS

---

平台架构：

```text
Museum AI OS
│
├── Museum Knowledge
├── Museum RAG
├── Museum Graph
├── Museum Agent
├── Museum Guide
├── Museum Digital Human
├── Museum Vision
├── Museum Navigation
├── Museum Analytics
└── Museum CMS
```

---

# 四十七、不同终端共享 AI 中台

同一套 Museum AI，可以运行在：

```text
数字人导览屏

手机小程序

馆内APP

机器人

AR眼镜

触摸屏

网站

微信

语音导览器
```

因此核心商业价值不是硬件。

而是：

> **Museum AI 中台。**

---

# 四十八、产品 SKU

建议未来形成四档。

### Guide Lite

```text
QR
+
Chat
+
RAG
```

---

### Guide Screen

```text
数字人
+
语音对话
```

---

### Guide Pro

```text
数字人
+
定位
+
路线
+
视觉识别
```

---

### Museum AI OS

```text
全馆 AI 中台
+
多终端
+
多 Agent
```

---

# 四十九、开源项目最终选型建议

| 模块 | 推荐 |
|---|---|
| Digital Human Orchestrator | OpenTalking |
| Real-time Avatar | MuseTalk |
| Realtime AI | LiveKit Agents |
| RAG | RAGFlow |
| Local ASR | sherpa-onnx |
| TTS | CosyVoice |
| Backend | FastAPI |
| Frontend | React / Next.js |
| Database | PostgreSQL |
| Vector | pgvector / Milvus |
| Cache | Redis |
| Container | Docker |
| 3D Avatar | UE5 MetaHuman |

OpenTalking 当前已经具备比较完整的实时数字人编排、WebRTC、STT/TTS/LLM和私有化部署能力，适合作为初期技术底座，但它应被视为可替换组件，而不是产品架构的中心。

---

# 五十、真正应该自主开发的五项核心能力

不要重复造：

```text
ASR
TTS
LLM
Lip Sync
Vector DB
```

这些会越来越商品化。

真正应该投入研发的是：

## ① Museum Knowledge Model

博物馆知识模型。

## ② Exhibit Context Engine

展品上下文。

## ③ Museum Guide Agent

导览智能体。

## ④ Tour Intelligence

个性化参观路线。

## ⑤ Museum AI Analytics

观众兴趣与知识需求分析。

---

# 五十一、产品竞争壁垒

未来竞争壁垒不是：

> “数字人逼不逼真。”

而是：

### 第一层

博物馆知识工程。

### 第二层

空间 Context。

### 第三层

观众 Context。

### 第四层

导览决策。

### 第五层

馆内数据闭环。

最终形成：

```text
观众
↓
互动
↓
数据
↓
AI理解
↓
更好的导览
↓
更多互动
↓
更好的数据
```

形成数据飞轮。

---

# 五十二、最终产品定义

整个项目建议最终定义为：

# Museum AI Guide

中文：

# 博物馆 AI 智能导览系统

核心产品不是：

> AI数字人。

而是：

> **具有博物馆专业知识、理解展览空间、理解当前展品、理解观众需求，并能实时自然交流的 AI 馆员。**

数字人只是：

> **AI 馆员的人格化视觉界面。**

这也是整个项目在未来两三年里最重要的产品定位。

---

# 五十三、推荐的研发顺序

整个项目建议严格按照：

```text
Museum Knowledge
        ↓
Museum RAG
        ↓
Museum Context
        ↓
Museum Agent
        ↓
Voice Agent
        ↓
Digital Human
        ↓
Navigation
        ↓
Personalization
```

而不是：

```text
先做一个漂亮数字人
↓
再想它能干什么
```

前一种路线是在研发：

> **AI博物馆产品。**

后一种路线最终很容易变成：

> **数字人展项。**

这两者未来的商业价值会有非常大的区别。