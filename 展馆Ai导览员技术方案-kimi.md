现实的路径是“馆藏知识库 RAG + 中文语音 + 实时数字人 + 展品/位置上下文 + 导览动作触发”拼装。下面按可用度分层。

## 一、最接近“博物馆导览”的参考项目

| 项目 | 适合怎么用 | 关键借鉴点/注意 |
|---|---|---|
| `ASUCICREPO/Cincinnati-Museum-Chatbot` | 借鉴整体架构 | AWS Bedrock Knowledge Base + S3 文档 + Amplify/Cognito；把公开讲解稿放 `public/` 可在回答里给引用链接，内部资料放 `private/` 只索引不直链，这个“可引用/不可引用”分区很适合博物馆。 缺点是绑 AWS、英文/云服务偏重。 |
| `cinekucia/artistic-chatbot-cikm2025` | 借鉴现场部署 | 论文明确是 voice-to-voice RAG，用于艺术展现场，知识库为 226 份策展资料，并讨论了公共文化空间部署挑战。 适合参考“现场噪声、自由提问、策展语料边界”。 |
| `luisrodriguesphd/agentic-rag-chatbot` | 可直接二开成文字/语音问答 | Apache-2.0；定位为 Ben Uri Gallery and Museum 的 AI Art Assistant，包含知识库检索、回答生成、数据索引和博物馆网页采集 pipeline。 没有数字人，但讲解问答骨架很正。 |
| `nouur-mohaamed/Your-Ai-Museum-Tourist-Guide` | 借鉴交互闭环 | 上传/拍摄文物 → 识别 → 生成讲解 → 翻译 → 语音导览 → 追问时用向量库取上下文。 像 hack 项目，但“拍照识物 + RAG 追问”流程可抄。 |
| `derekphilipau/museum-semantic-search` | 借鉴馆藏语义检索 | MIT；做跨馆藏品语义搜索，并关联 MuseRAG++、CLIP 艺术品相似搜索、National Museum of Norway embedding 检索等方向。 |
| `zyra-project/terraviz` 的 Orbit docent | 强烈借鉴“对话触发导览动作” | 它不是博物馆，但数字 docent 设计很好：本地关键词引擎保证离线可用，LLM 流式增强；LLM 输出内嵌 `<<LOAD:DATASET_ID>>`，前端解析成“加载展品/跳转/播放”按钮。 这套动作协议很适合“带我去这件展品/播放这段讲解/打开高清图”。 |

## 二、知识库与对话编排：选一个做 backbone

优先建议：**RAGFlow** 或 **Dify**；中文私有化、代码掌控强则看 **Langchain-Chatchat**；快速知识问答可看 FastGPT/MaxKB/Anything-LLM，但要注意许可。

- `infiniflow/ragflow`：适合讲解稿、图录、论文、修复报告等复杂 PDF 的深度文档理解与带引用问答；资料显示其为 Apache-2.0。
- `langgenius/dify`：适合做导览工作流，例如“观众提问 → 检索馆藏 → 判断是否在展 → 生成讲解 → 触发路线/高清图/语音”；但 Dify 是 Apache-2.0 基础上带附加条件，商用 SaaS 要核条款。
- `labring/FastGPT`：知识库问答上手快、Flow 编排方便；但其开源许可带额外限制，明确有“no unauthorized SaaS”一类约束，做对外收费导览要谨慎。
- `1Panel-dev/MaxKB`：中文知识库问答友好，但 GPL-3.0；二开分发要接受 copyleft。
- `Mintplex-Labs/anything-llm`：MIT，桌面/Docker 一体化，适合馆方内部先做 POC。

## 三、中文语音链路：嘈杂展厅里要单独选型

- ASR：`modelscope/FunASR` / SenseVoice。资料说明 FunASR/SenseVoice 代码为 MIT，模型权重按各 model card；SenseVoiceSmall 支持中文、粤语、英日韩，Fun-ASR-Nano-2512 为 Apache-2.0。 展厅建议：VAD 打断 + 流式识别 + 近讲麦克风/定向麦。
- TTS/声音克隆：中文优先看 CosyVoice、IndexTTS、GPT-SoVITS； roundup 里把 CosyVoice 列为中英日韩及中文方言、支持情绪和声音克隆，IndexTTS 更偏中文自然度，ChatTTS 轻量适合原型。 GPT-SoVITS 适合做“馆长/讲解员音色”，资料称其 MIT、消费级显卡可跑、zero-shot 可用、1 分钟以上干净音频再微调更稳。

## 四、数字人/唇形：分成“实时对话”和“预生成讲解视频”

**实时对话数字人：**

- `lipku/eracs/metahuman-stream` 或改名后的 LiveTalking 系列：最贴近实时导览屏。功能包括 ERNerf/MuseTalk/Wav2Lip/Ultralight 多模型、声音克隆、说话打断、全身拼接、RTMP/WebRTC、空闲时播自定义视频、多并发。 注意：若选 Wav2Lip 引擎，原 Wav2Lip 仓库声明仅个人/研究/非商用，商用要联系 Sync Labs。 所以商用实时导览更建议走 MuseTalk/LatentSync 路线。
- `TMElyralab/MuseTalk`：官方说明代码 MIT、训练模型可商用，1.5 版提升清晰度、身份一致性和唇音同步，并开放训练代码。 适合数字导览员的实时唇形引擎。
- `bytedance/LatentSync`：Apache-2.0，适合高质量“已有讲解视频换音频/多语言重配音”；资料称 v1.5 约 8GB VRAM，v1.6 约 18GB。
- `PunithVT/ai-avatar-system`：如果想快速有“可登录、可管理 avatar、可对话”的 Web 服务，可重点看；自述 MIT、FastAPI + Next.js + Postgres/JWT，集成 Whisper、Claude/OpenAI 或本地 Ollama/vLLM、MuseTalk V1.5、声音克隆、barge-in。

**预生成讲解视频/离线数字人：**

- `duixcom/Duix-Avatar` / HeyGem：适合做“每段展品讲解视频”的离线克隆与合成；官方 README 也说明它做数字人克隆和非实时视频合成，实时互动要接 duix.com。 许可不是标准 OSI，商用阈值/品牌条款要单独审，尤其做大量观众终端时。

## 五、馆藏数据源与高清展示

- `collectionspace` / `lyrasis/cspace-services`：正规馆藏信息管理，RESTful API，开源，ECL-2.0。 适合作为展品权威元数据源。
- `omeka/omeka-s`：面向大学、画廊、图书馆、档案馆、博物馆的 web publication system，强调 items/media/metadata 池；GPLv3。 适合中小馆快速发布展品与多媒体。
- IIIF 展示层：Mirador、Universal Viewer、OpenSeadragon。IIIF 官方资料称 Mirador 是开源 web 多窗口图像查看/比较/标注平台，v4 为当前主线；Universal Viewer 更偏 view-only，且在国家文化遗产机构中常见。 导览员回答时可直接拉起高清局部：`“看左上角这枚印章” → 前端 zoom 到 annotation`。

## 六、如果做实体导览机器人

- `hsp-iit/tour-guide-robot`：R1 机器人导览模块与自主导航配置，含视觉/人机交互、Gazebo 仿真、Docker、行为树技能。 博物馆场景里 ROS gmapping/AMCL 被验证可用，但论文也提醒：空旷、少几何特征的展厅对低量程激光不友好，需要更好 LiDAR 或临时特征。
- `mahbubiftekhar/RoboTour`：博物馆/美术馆导览机器人教学型项目，Android 选展品 + 服务器中转 + 机器人路径导航。 年代较早，只适合借架构。

## 推荐落地组合

**展厅立式导览屏/触摸屏：**
`CollectionSpace 或 Omeka S` 做馆藏源 → `RAGFlow/Dify` 做知识库与工作流 → `FunASR SenseVoice` 流式 ASR → `Qwen/本地 LLM` → `CosyVoice/GPT-SoVITS` → `LiveTalking + MuseTalk` 实时数字人 → `Mirador/Universal Viewer` 拉高清图 → 用 Orbit 式动作标记触发“打开展品/规划路线/播放讲解/切换语言”。

**观众手机小程序/H5：**
少上重数字人，优先文字 + 语音 + 高清图；数字人可降级为预生成头像或 HeyGem/Duix 离线讲解视频，但实时互动仍走 WebRTC 音频 + RAG。

**必须过的合规关：**
优先 MIT/Apache-2.0；模型权重、训练数据、音色授权、真人肖像授权分开审；避开 Wav2Lip 商用、SadTalker 许可自述冲突、FastGPT/Dify 的 SaaS 限制、Duix 的社区许可阈值与品牌要求、Omeka GPLv3 的 copyleft。讲解回答要强制引用馆藏来源，检索不到就说“我还不确定”，这是博物馆场景比“像人”更重要的底线。