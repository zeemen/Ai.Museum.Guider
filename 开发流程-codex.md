## 结论

**可行，而且这个项目很适合采用“Codex主导、工程师把关”的AI原生开发模式。**

但“主导开发”应定义为：

> **Codex负责理解技术说明、拆分任务、编写代码、运行构建与测试、修复问题、维护文档和提交PR；人类工程师负责架构决策、3D视觉资产、硬件声学、现场调试、安全审核和最终验收。**

Codex目前可以直接操作本地文件夹、代码仓库、终端和开发工具，能够编辑代码、执行命令和测试；Codex应用还支持多智能体并行、worktree、Skills、Git操作及GitHub代码审查，适合承担本项目大部分软件工程工作。([OpenAI Help Center][1])

---

# 一、Codex能承担多少工作

以下比例是基于项目结构的工程估算，不是OpenAI官方承诺。

| 项目部分           | Codex主导程度 | 说明               |
| -------------- | --------: | ---------------- |
| 项目脚手架与仓库       |       90% | 目录、构建、配置、规范、CI   |
| Unreal C++开发   |   70%—85% | 网络、状态机、音频、插件、日志  |
| 火山引擎SDK封装      |   75%—90% | 接口封装、事件适配、错误处理   |
| 本地Device Agent |   85%—95% | .NET服务、缓存、看门狗、更新 |
| 后端及管理后台        |   85%—95% | API、数据库、后台页面、权限  |
| RAG知识管线        |   75%—90% | 入库、检索、评测、发布流程    |
| 测试与CI/CD       |   85%—95% | 单元测试、集成测试、自动构建   |
| Unreal蓝图和资产    |   30%—50% | 可辅助，但不宜完全自动化     |
| 角色建模与动画        |   10%—30% | 主要由3D美术和动画师完成    |
| 声学与硬件调试        |   10%—20% | 必须现场人工测量与调整      |
| 内容、法务和验收       |   10%—20% | 馆方专家与负责人审批       |

软件工程部分采用Codex后，原计划8—10人的MVP团队，有机会压缩为**5—7人的核心团队**，但不建议取消UE技术负责人、技术美术、QA和硬件声学角色。

---

# 二、最适合Codex的项目组织方式

## 1. 采用一个主仓库

```text
museum-digital-human/
├── unreal-client/
├── volcengine-unreal-plugin/
├── local-device-agent/
├── cloud-control-api/
├── admin-console/
├── knowledge-pipeline/
├── protocol/
├── automation/
├── deployment/
├── tests/
├── docs/
├── AGENTS.md
└── .codex/
    └── skills/
```

Codex打开项目根目录后，可以理解整个系统，同时对子模块分别工作。

## 2. 软件逻辑尽量“文本化、代码化”

Codex最擅长处理：

* C++
* C#
* Python
* TypeScript
* JSON/YAML
* SQL
* 构建脚本
* 测试代码
* Markdown文档

因此，Unreal项目应遵循：

```text
核心逻辑 → C++
业务配置 → JSON / DataTable / DataAsset生成脚本
接口协议 → JSON Schema / Protobuf
动作映射 → 配置表
场景参数 → 配置文件
自动化 → Commandlet / Python / UAT
```

不要把大量核心业务逻辑只写在复杂Blueprint中。

Unreal的`.uasset`和`.umap`主要是二进制文件，不能像普通文本代码一样直接合并，通常需要锁定后编辑。因此，Codex不适合同时让多个代理修改同一个蓝图、关卡或动画资产。([Epic Games Developers][2])

---

# 三、Codex与Unreal的合理分工

## Codex主导

Codex可以主导开发：

* Unreal C++项目框架
* 火山RTC Unreal插件
* 音频采集与播放组件
* AI会话管理组件
* 打断状态机
* 字幕事件系统
* 数字人状态机
* 动作标签路由
* 触摸UI逻辑
* 摄像头抽帧与上传
* 本地FAQ缓存
* 网络降级
* 日志与遥测
* 自动更新
* 进程看门狗
* 自动构建、打包和测试

## 人工制作，Codex辅助

以下内容需要在Unreal Editor中由UE工程师或技术美术完成：

* 数字人角色导入
* 骨架和重定向
* Animation Blueprint最终调试
* Control Rig
* 面部BlendShape映射
* 材质效果
* 灯光
* Niagara效果
* 触摸界面视觉排版
* 场景构图
* 动作混合视觉验收

Codex可以生成Editor Utility、Python脚本、Commandlet和检查工具，帮助批量处理资产。Epic官方提供Editor自动化、Unreal Automation Tool和命令行测试能力，适合由Codex编写自动化脚本并执行。([Epic Games Developers][3])

---

# 四、建议为Codex建立的Skills

不要每次都把全部技术说明重新发送给Codex。建议把项目规范固化为可复用Skills。

## 1. Unreal开发Skill

包含：

* UE版本
* C++命名规范
* 模块和插件结构
* UObject生命周期规则
* 游戏线程和音频线程边界
* 日志规范
* 禁止在Tick中执行的操作
* Blueprint暴露规范
* 目标帧率和显存限制
* 打包与测试命令

## 2. 火山引擎接入Skill

包含：

* SDK封装层级
* Token获取方式
* RTC事件映射
* ASR、TTS、LLM事件
* 视觉请求格式
* 超时与重试
* 打断规则
* DEV/STAGING/PROD隔离
* 禁止客户端保存AK/SK

## 3. 实时音频Skill

包含：

* PCM格式
* 采样率
* 缓冲长度
* Audio Mixer规则
* AEC参考音频
* Jitter Buffer
* 播放主时钟
* 打断Flush流程
* 口型同步规则

## 4. 展馆RAG Skill

包含：

* 知识分层
* 元数据Schema
* 实体直连
* FAQ快道
* Hybrid RAG
* 引用校验
* 禁止编造
* 口播短句规范
* 馆方审核流程

## 5. 测试与发布Skill

包含：

* 单元测试要求
* 黄金集运行规则
* Unreal自动化测试
* 目标机性能测试
* PR检查项
* 发布版本号
* 回滚方案
* 交付物清单

Codex支持使用Skills保存团队规范和重复工作流程，并能在不同任务中持续应用这些规则。([OpenAI Help Center][1])

---

# 五、Codex主导开发的工作模式

## 模式A：架构与高风险任务

使用人工审批较严格的模式。

适用于：

* 总体架构修改
* 火山引擎认证
* 安全与权限
* 数据库迁移
* 自动更新
* 生产部署
* API密钥管理

流程：

```text
Codex分析
→ 提交设计方案
→ 技术负责人审核
→ Codex实现
→ 自动测试
→ 人工代码审查
→ 合并
```

## 模式B：常规功能开发

适用于：

* 新增组件
* 新增接口
* UI业务逻辑
* 配置系统
* 日志
* 单元测试
* 文档

流程：

```text
Issue
→ Codex建立worktree
→ 编码
→ 编译
→ 测试
→ 提交PR
→ 人工复核
```

## 模式C：重复性自动化工作

可以给予Codex更大自主权：

* 补测试
* 修复编译警告
* 格式化代码
* 更新接口文档
* 生成Mock数据
* 检查资源命名
* 每日构建
* 日志分析
* CI失败修复

Codex能够在独立环境中执行代码任务，也支持多个代理利用worktree并行处理不同工作项；它还可以在GitHub中自动执行代码审查。([OpenAI Help Center][1])

---

# 六、推荐的多Agent开发分工

不要让一个Codex会话持续承担整个项目。建议建立多个职责固定的代理。

| Codex代理           | 负责范围           |
| ----------------- | -------------- |
| Architect Agent   | 架构、协议、ADR、模块边界 |
| Unreal Core Agent | Unreal C++客户端  |
| Volcengine Agent  | 火山RTC和AI接口     |
| Device Agent      | 本地服务、看门狗、缓存    |
| Backend Agent     | 云端API、数据库、管理后台 |
| RAG Agent         | 知识入库、检索、评测     |
| Test Agent        | 单元、集成、场景和性能测试  |
| Release Agent     | 打包、安装、版本、回滚    |
| Review Agent      | PR审查、安全和代码质量   |

每个代理拥有独立worktree，例如：

```text
worktrees/
├── unreal-core/
├── volcengine-plugin/
├── device-agent/
├── backend/
├── rag/
└── tests/
```

但必须禁止多个代理同时编辑：

* 同一个`.uasset`
* 同一个`.umap`
* 同一个角色蓝图
* 同一个动画状态机
* 同一个项目配置文件

---

# 七、从头开始的Codex主导流程

## 阶段1：建立AI可读的项目基线

首先交给Codex：

1. 读取产品技术说明书。
2. 生成项目架构决策记录。
3. 生成仓库目录。
4. 生成`AGENTS.md`。
5. 生成编码规范。
6. 生成接口Schema。
7. 生成任务Backlog。
8. 生成风险登记表。
9. 生成验收矩阵。
10. 初始化CI。

阶段输出：

```text
docs/
├── architecture.md
├── product-baseline.md
├── adr/
├── api-contracts/
├── testing-strategy.md
├── deployment.md
└── risk-register.md
```

## 阶段2：三个风险PoC并行

### Agent 1：RTX 4080目标机PoC

开发：

* Unreal 4K项目
* 测试角色
* 触摸
* 麦克风
* 摄像头
* 性能采集
* 连续运行测试

### Agent 2：火山实时对话PoC

开发：

* Windows RTC Demo
* Token服务
* ASR
* LLM
* TTS
* 字幕
* 打断
* 弱网重连

### Agent 3：Unreal RTC插件PoC

开发：

* SDK第三方库封装
* Unreal模块
* 事件委托
* 麦克风推流
* AI音频回放
* 状态管理

三个PoC均通过后，再开始正式功能开发。

## 阶段3：完成垂直闭环

Codex应先完成一个最小完整流程：

```text
用户靠近
→ 数字人欢迎
→ 用户提问
→ 火山ASR
→ 大模型回答
→ 火山TTS
→ Unreal播放
→ 口型和动作
→ 用户打断
→ 数字人切换倾听
```

这一阶段只使用：

* 一个角色
* 一个展品
* 一个FAQ
* 一个视觉问题
* 三个动作
* 两种表情

不要先开发完整后台或数百条知识。

## 阶段4：模块并行开发

闭环稳定后，再由多个Codex代理并行完成：

* 触摸导览
* 展馆RAG
* 视觉理解
* 动作系统
* 内容后台
* 本地缓存
* 断网模式
* 设备管理
* 自动更新
* 日志与监控
* 黄金集测试

## 阶段5：自动测试体系

Codex负责生成并运行：

* C++ Automation Tests
* .NET单元测试
* API集成测试
* RAG黄金集
* 网络故障注入
* Token过期测试
* RTC重连测试
* Unreal启动与退出测试
* 截图对比测试
* 内存和显存巡检

Unreal的Automation Test Framework支持单元测试、功能测试、内容压力测试及截图比较，也可以从命令行运行测试并输出JSON和HTML报告，非常适合Codex接入CI。([Epic Games Developers][4])

## 阶段6：目标机自动验证

目标机部署一个CI Runner，Codex提交代码后自动执行：

```text
拉取代码
→ 编译Unreal
→ 打包Windows程序
→ 安装到目标机
→ 启动程序
→ 运行自动化场景
→ 采集FPS、显存、内存
→ 保存截图和日志
→ 生成测试报告
```

Codex根据报告修复代码，但涉及画面美感、动作自然度和拾音效果的判断，仍由人工完成。

---

# 八、人类团队仍然必须承担的角色

## 技术负责人

* 决定架构
* 审批PR
* 控制技术债务
* 管理生产权限
* 判断Codex方案是否合理

## Unreal技术美术

* 角色效果
* 动作混合
* 材质和灯光
* 画质与性能平衡
* `.uasset`资产管理

## 硬件与声学工程师

* 阵列麦克风
* AEC
* 音箱位置
* 交互区域
* 展厅噪声
* 散热和持续运行

## QA与馆方专家

* 内容准确性
* 展品信息
* 拒答边界
* 现场交互体验
* 最终验收

---

# 九、Codex使用的安全边界

Codex不能获得无限制的生产权限。

| 权限        | 建议策略  |
| --------- | ----- |
| 读取仓库      | 允许    |
| 修改功能分支    | 允许    |
| 运行本地测试    | 允许    |
| 创建PR      | 允许    |
| 直接合并主分支   | 禁止    |
| 访问DEV密钥   | 受限允许  |
| 访问生产AK/SK | 禁止    |
| 发布STAGING | 人工审批  |
| 发布PROD    | 双人审批  |
| 修改数据库结构   | 必须审批  |
| 修改自动更新逻辑  | 必须审批  |
| 操作现场硬件    | 仅测试环境 |

尤其要避免：

* 将火山引擎AK/SK放进Codex提示词
* 把生产密钥提交到Git
* 允许代理直接发布生产版本
* 让代理自动修改馆方已审核内容
* 多代理同时修改同一Unreal二进制资产

---

# 十、团队规模建议

采用Codex主导后，MVP核心团队建议：

| 角色            |    人数 |
| ------------- | ----: |
| 产品兼技术负责人      |     1 |
| Unreal C++负责人 |     1 |
| UE技术美术/动画     |     1 |
| 后端兼AI集成工程师    |     1 |
| QA兼设备测试       |     1 |
| 内容运营/馆方专家     |     1 |
| 硬件声学支持        | 阶段性参与 |

其中Codex承担：

* 初级和中级开发工作
* 多模块并行编码
* 测试工程
* 文档工程
* DevOps
* 代码审查辅助
* 故障分析

但至少需要一名真正理解Unreal C++、实时音频和多线程问题的高级工程师，不能由纯产品人员仅靠Codex直接完成生产项目。

---

# 十一、最终推荐模式

推荐采用：

> **1名技术负责人 + 1名UE工程师 + 1名技术美术 + 1名后端/AI工程师 + 1名QA，配合6—9个职责固定的Codex代理。**

工作原则是：

```text
人制定目标和验收标准
Codex拆任务并实现
CI自动验证
Codex修复
工程师审查
目标机实测
馆方验收
```

因此，答案不是“让Codex替代整个开发团队”，而是：

> **把Codex建设成这个项目的虚拟研发团队，让少量高级工程人员负责定义、评审和验收。**

这能够显著减少重复编码、接口联调、测试、文档和DevOps工作，但数字人最终是否自然、展馆现场是否听得清、触摸是否好用、硬件是否稳定，仍必须由专业人员现场判断。

[1]: https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan.pdf?utm_source=chatgpt.com "Using Codex with your ChatGPT plan | OpenAI Help Center"
[2]: https://dev.epicgames.com/documentation/en-us/unreal-engine/using-perforce-as-source-control-for-unreal-engine?utm_source=chatgpt.com "Using Perforce as Source Control for Unreal Engine | Unreal Engine 5.8 Documentation | Epic Developer Community"
[3]: https://dev.epicgames.com/documentation/en-us/unreal-engine/unreal-automation-tool-overview-for-unreal-engine?utm_source=chatgpt.com "Unreal Automation Tool Overview for Unreal Engine | Unreal Engine 5.8 Documentation | Epic Developer Community"
[4]: https://dev.epicgames.com/documentation/en-us/unreal-engine/write-cplusplus-tests-in-unreal-engine?utm_source=chatgpt.com "Write C++ Tests in Unreal Engine | Unreal Engine 5.8 Documentation | Epic Developer Community"
