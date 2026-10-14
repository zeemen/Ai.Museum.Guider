# MetaHuman 映射表

> ovr-viseme → ARKit 52 blendshape / mood → 表情组合 / gesture → 动画资源

**本文由 `assets/js/protocol.js` 自动生成，请勿手改。**
改数值请改 protocol.js 里的 `VISEME_TO_ARKIT` / `ARKIT_EXPRESSIONS` / `GESTURES` / `MOODS` 再重新生成。

---

## 一、口型：OVR 15 音素 → ARKit blendshape

UE 侧从 `speak` 指令拿到 `visemes` 时间轴后，按本节把每个音素展开成 blendshape 曲线。
数值为 0~1 目标权重；多个 blendshape 同时生效，叠加后需 Clamp 到 1（否则穿模）。

### 正向映射（按音素查）

**`sil`** — 静音/停顿

> `jawOpen` **0.00**　`mouthClose` **0.10**　`mouthPress_L` **0.05**　`mouthPress_R` **0.05**

**`PP`** — b p m（双唇闭合爆破）

> `jawOpen` **0.02**　`mouthClose` **0.85**　`mouthPress_L` **0.55**　`mouthPress_R` **0.55**

**`FF`** — f（上齿咬下唇）

> `jawOpen` **0.18**　`mouthFunnel` **0.35**　`mouthLowerDown_L` **0.25**　`mouthLowerDown_R` **0.25**　`mouthUpperUp_L` **0.30**　`mouthUpperUp_R` **0.30**

**`TH`** — th（齿间，中文罕见）

> `jawOpen` **0.28**　`tongueOut` **0.35**　`mouthStretch_L` **0.20**　`mouthStretch_R` **0.20**

**`DD`** — d t n l（舌尖抵上齿龈）

> `jawOpen` **0.22**　`mouthShrugLower` **0.30**　`mouthStretch_L` **0.12**　`mouthStretch_R` **0.12**

**`kk`** — g k h（舌根抬起）

> `jawOpen` **0.40**　`mouthShrugUpper` **0.25**　`mouthFunnel` **0.12**

**`CH`** — j q x zh ch sh（舌面贴近硬腭）

> `jawOpen` **0.16**　`mouthPucker` **0.40**　`mouthFunnel` **0.22**

**`SS`** — z c s（舌尖近齿、齿缝出气）

> `jawOpen` **0.12**　`mouthSmile_L` **0.18**　`mouthSmile_R` **0.18**　`mouthStretch_L` **0.22**　`mouthStretch_R` **0.22**

**`nn`** — n ng（韵尾鼻音，唇略开）

> `jawOpen` **0.08**　`mouthClose` **0.35**　`mouthRollLower` **0.15**

**`RR`** — r er（卷舌元音）

> `jawOpen` **0.24**　`mouthPucker` **0.35**　`mouthFunnel` **0.18**　`tongueOut` **0.10**

**`aa`** — a ai ao an ang（最大开口）

> `jawOpen` **0.85**　`mouthLowerDown_L` **0.45**　`mouthLowerDown_R` **0.45**

**`E`** — e ei en eng（半开）

> `jawOpen` **0.45**　`mouthStretch_L` **0.30**　`mouthStretch_R` **0.30**　`mouthLowerDown_L` **0.20**　`mouthLowerDown_R` **0.20**

**`ih`** — i y（展唇，开口小）

> `jawOpen` **0.18**　`mouthSmile_L` **0.42**　`mouthSmile_R` **0.42**　`mouthStretch_L` **0.18**　`mouthStretch_R` **0.18**

**`oh`** — o ong（圆唇）

> `jawOpen` **0.55**　`mouthFunnel` **0.60**　`mouthPucker` **0.25**

**`ou`** — u ü w（撮唇前突）

> `jawOpen` **0.20**　`mouthPucker` **0.80**　`mouthFunnel` **0.30**　`cheekPuff` **0.10**

### 反向索引（按 blendshape 查：哪些音素会动它）

| ARKit blendshape | 触发音素（权重） |
|---|---|
| `cheekPuff` | `ou` 0.10 |
| `jawOpen` | `sil` 0.00　`PP` 0.02　`FF` 0.18　`TH` 0.28　`DD` 0.22　`kk` 0.40　`CH` 0.16　`SS` 0.12　`nn` 0.08　`RR` 0.24　`aa` 0.85　`E` 0.45　`ih` 0.18　`oh` 0.55　`ou` 0.20 |
| `mouthClose` | `sil` 0.10　`PP` 0.85　`nn` 0.35 |
| `mouthFunnel` | `FF` 0.35　`kk` 0.12　`CH` 0.22　`RR` 0.18　`oh` 0.60　`ou` 0.30 |
| `mouthLowerDown_L` | `FF` 0.25　`aa` 0.45　`E` 0.20 |
| `mouthLowerDown_R` | `FF` 0.25　`aa` 0.45　`E` 0.20 |
| `mouthPress_L` | `sil` 0.05　`PP` 0.55 |
| `mouthPress_R` | `sil` 0.05　`PP` 0.55 |
| `mouthPucker` | `CH` 0.40　`RR` 0.35　`oh` 0.25　`ou` 0.80 |
| `mouthRollLower` | `nn` 0.15 |
| `mouthShrugLower` | `DD` 0.30 |
| `mouthShrugUpper` | `kk` 0.25 |
| `mouthSmile_L` | `SS` 0.18　`ih` 0.42 |
| `mouthSmile_R` | `SS` 0.18　`ih` 0.42 |
| `mouthStretch_L` | `TH` 0.20　`DD` 0.12　`SS` 0.22　`E` 0.30　`ih` 0.18 |
| `mouthStretch_R` | `TH` 0.20　`DD` 0.12　`SS` 0.22　`E` 0.30　`ih` 0.18 |
| `mouthUpperUp_L` | `FF` 0.30 |
| `mouthUpperUp_R` | `FF` 0.30 |
| `tongueOut` | `TH` 0.35　`RR` 0.10 |

> 共 15 音素 / 19 个 blendshape。
MetaHuman 的 ARKit 命名与 Live Link Face 一致，Control Rig 上直接按名字取即可。

---

## 二、情绪：mood → ARKit 表情组合

| mood | 中文 | ARKit 组合（权重） | UE 预设名 | SVG 对照 |
|---|---|---|---|---|
| `idle` | 待机 | `browInnerUp` 0.05　`eyeBlink_L` 0.05　`eyeBlink_R` 0.05　`mouthSmile_L` 0.10　`mouthSmile_R` 0.10 | `neutral_idle` | `neutral` |
| `welcome` | 迎宾 | `browInnerUp` 0.30　`browOuterUp_L` 0.35　`browOuterUp_R` 0.35　`cheekSquint_L` 0.25　`cheekSquint_R` 0.25　`mouthSmile_L` 0.65　`mouthSmile_R` 0.65 | `greeting_warm` | `welcoming` |
| `listening` | 聆听 | `browInnerUp` 0.18　`eyeWide_L` 0.15　`eyeWide_R` 0.15　`mouthSmile_L` 0.22　`mouthSmile_R` 0.22 | `attentive` | `listen` |
| `thinking` | 思考 | `browDown_L` 0.25　`browDown_R` 0.30　`browInnerUp` 0.40　`eyeSquint_L` 0.20　`eyeSquint_R` 0.20　`mouthPucker` 0.15　`eyeLookUp_L` 0.30　`eyeLookUp_R` 0.30 | `thinking` | `thinking` |
| `speaking` | 讲解 | `browOuterUp_L` 0.18　`browOuterUp_R` 0.18　`mouthSmile_L` 0.18　`mouthSmile_R` 0.18 | `talking_open` | `speaking` |
| `happy` | 愉快 | `cheekSquint_L` 0.45　`cheekSquint_R` 0.45　`mouthSmile_L` 0.85　`mouthSmile_R` 0.85　`eyeSquint_L` 0.35　`eyeSquint_R` 0.35 | `smile_bright` | `happy` |
| `curious` | 好奇 | `browOuterUp_L` 0.55　`browOuterUp_R` 0.55　`browInnerUp` 0.10　`eyeWide_L` 0.20　`eyeWide_R` 0.20　`mouthSmile_L` 0.15　`mouthSmile_R` 0.22 | `curious_brow` | `curious` |
| `concerned` | 关切 | `browInnerUp` 0.55　`browDown_L` 0.20　`browDown_R` 0.20　`mouthFrown_L` 0.30　`mouthFrown_R` 0.30 | `concerned` | `concerned` |
| `guide` | 引路 | `browOuterUp_L` 0.30　`browOuterUp_R` 0.30　`cheekSquint_L` 0.20　`cheekSquint_R` 0.20　`mouthSmile_L` 0.50　`mouthSmile_R` 0.50 | `presenting` | `welcome` |
| `farewell` | 告别 | `cheekSquint_L` 0.40　`cheekSquint_R` 0.40　`mouthSmile_L` 0.80　`mouthSmile_R` 0.80 | `smile_wave` | `happy` |

### 默认视线（mood 附带，可被后续 `gaze` 指令覆盖）

| mood | gaze x | gaze y |
|---|---|---|
| `idle` | 0 | 0 |
| `welcome` | 0 | 0.05 |
| `listening` | 0.05 | 0 |
| `thinking` | -0.55 | -0.5 |
| `speaking` | 0 | 0 |
| `happy` | 0 | 0 |
| `curious` | 0.2 | -0.1 |
| `concerned` | -0.1 | 0.25 |
| `guide` | -0.5 | -0.15 |
| `farewell` | 0 | 0 |

---

## 三、动作：gesture → Animation Sequence

UE 侧按下面的名字建资源，登记进 DataTable 即可被协议驱动。
**资源没做完不影响联调** —— 未实现的动作会被静默忽略。

| name | 中文 | UE 资源名 | 时长(ms) | 建议存放路径 |
|---|---|---|---|---|
| `nod` | 点头 | `AS_Greet_Nod` | 1150 | `/Game/Guide/Animations/Greet_Nod` |
| `shake` | 摇头 | `AS_Deny_Shake` | 1150 | `/Game/Guide/Animations/Deny_Shake` |
| `tilt` | 歪头 | `AS_Idle_TiltHead` | 1000 | `/Game/Guide/Animations/Idle_TiltHead` |
| `bow` | 欠身 | `AS_Greet_BowLight` | 1500 | `/Game/Guide/Animations/Greet_BowLight` |
| `wave` | 招手 | `AS_Greet_Wave` | 1900 | `/Game/Guide/Animations/Greet_Wave` |
| `present` | 引导手势 | `AS_Guide_PresentLeft` | 1700 | `/Game/Guide/Animations/Guide_PresentLeft` |
| `think` | 托腮思考 | `AS_Idle_HandToChin` | 2400 | `/Game/Guide/Animations/Idle_HandToChin` |
| `listen` | 前倾聆听 | `AS_Idle_LeanIn` | 900 | `/Game/Guide/Animations/Idle_LeanIn` |
| `point` | 指向 | `AS_Guide_PointAhead` | 1500 | `/Game/Guide/Animations/Guide_PointAhead` |
| `shrug` | 摊手 | `AS_Idle_Shrug` | 1200 | `/Game/Guide/Animations/Idle_Shrug` |

---

## 四、mood × gesture 实际组合

大脑实际会下发的组合（前端 `planPerformance()` 产出），UE 侧照这些组合做混合测试即可覆盖绝大多数场景：

| 场景 | mood | gesture |
|---|---|---|
| 开场迎宾 | `welcome` | bow |
| 观众提问后聆听 | `listening` | （无） |
| 检索/生成中 | `thinking` | think |
| 讲解路线、推荐展区 | `guide` | present |
| 指向大屏、光影秀 | `speaking` | point |
| 被感谢、评价满意 | `farewell 或 happy` | wave 或 nod |
| 答不上来、转人工 | `concerned` | （无） |
| 主动搭话 | `curious` | tilt |
| 提到参观时长 | `speaking` | nod |

---

## 五、实现要点（这几条决定像不像真人）

1. **blendshape 叠加后必须 Clamp 到 1**。例如同时收到 `mouthSmile_L` 与 `mouthStretch_L` 很容易超 1，超了会穿模。
2. **过渡用协议里的 `duration`**（默认 520ms），不要用 0 硬切 —— 硬切看起来像掉帧。
3. **转头要有骨骼约束**。`headTurn` 上限 ±30°，但 MetaHuman 头颈转 30° 已经很夸张；建议按 0.6 缩放，并让脊椎轻微跟随。
4. **呼吸和微动作不能停**。静止时也要有胸腔起伏、3~5 秒一次眨眼、随机的轻微环顾 —— 这是"像真人"和"像雕塑"的分界线。
5. **打断要快**。收到 `interrupt` 后：停音频 → 表情 150ms 淡到 `listening` → 动作 blendOut，整段不超过 250ms。
6. **`speak` 的音频归属**：像素流部署下 UE 自己播音频（随视频流回传），浏览器不会再播，不要出现双声。
