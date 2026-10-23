# NarrativeComposer（讲解生成 · `28` 号 P0-2）

> 上位依据：`28.导览讲解实用化基线 V1.0` §4 **P0-2**、§2 判据 **M3 / M4**。
> 一句话：**模型只负责「把事实讲成人话」，不负责「决定讲什么事实」。**

## 1. 为什么不是「直接调 LLM 写讲解」

`28` 的诊断结论是：现系统只有模板渲染（`材质：青铜。年代：商代。`），缺叙事能力。
但如果直接放 LLM 自由发挥，会把最值钱的东西丢掉 —— **零幻觉纪律**。

所以生成层插在证据层之后，且**输出必须逐句挂出处**：

```
exhibit(内容包)
   │  facts.* / context[i] / aliases[i] / name / museum   ← 可引用白名单
   │  unknowns[i]                                        ← 明确不许说
   ▼
prompt(config/prompts/narrative-zh.md) + audience + target_seconds
   ▼
LLM（DeepSeek，经 A 区 Model Gateway）
   ▼  { script, claims[{text, fact_refs}], omitted_unknowns }
句级回查  ← 本模块
   ├─ fact_refs 必须落在白名单        → 否则**整稿拒收**
   ├─ claim.text 必须是稿中原句       → 否则**整稿拒收**
   ├─ 句子没挂 claim                  → 删该句
   ├─ 句子里的数字必须出自被引证据     → 否则删该句
   ├─ 命中禁用语 / 抄 unknowns 措辞    → 删该句
   └─ 删太多（>40% 或留存 <3 句）     → **整稿拒收，不交半成品**
```

**为什么有「整稿拒收」和「删句」两档**：出处链断了（引用不存在的字段、引用 unknowns、
声称写过但稿里没有）说明模型在编造**证据关系**，这是纪律问题；数字对不上或说了句没出处的话，
是单句质量问题，删掉还能用。两者不能混为一谈 —— 都不放过，但处置不同。

## 2. 文件

| 文件 | 职责 |
|---|---|
| `services/museum-agent/museum_agent/narrative.py` | 证据索引、提示词装配、句级回查、指标、CLI |
| `services/museum-agent/museum_agent/llm_gateway.py` | 经 A 区网关的 HTTP 客户端（**不出现任何厂商名**，只认实例名） |
| `config/prompts/narrative-zh.md` | 提示词**运行时副本**（与 `导览讲解基线/prompts/narrative-zh.md` 逐字节一致，测试防漂移） |
| `services/museum-agent/tests/test_narrative.py` | 33 项（全部离线：Stub LLM + `httpx.MockTransport`） |
| `museum-realtime/src/gateway/server.js` | A 区本机 HTTP 桥（`npm run gateway:serve`） |

## 3. 怎么跑

```bash
# 1) 起 A 区网关桥（DeepSeek 密钥只在这里读）
cd museum-realtime && DEEPSEEK_API_KEY=sk-xxx npm run gateway:serve

# 2) 出稿
cd ../Ai-museum-Guider-GPT/museum-ai-guide
PYTHONPATH=services/museum-agent .venv/bin/python -m museum_agent.narrative \
  --package "../../导览讲解基线/content/exhibits.json" \
  --exhibit 后母戊鼎 --audience general --target-seconds 100 --out /tmp/n1.json

# 只看提示词、不花钱
... --print-prompt
```

环境变量：`MODEL_GATEWAY_URL`（默认 `http://127.0.0.1:8099`）、`MODEL_GATEWAY_TOKEN`、
`GUIDE_LLM_INSTANCE`（默认 `deepseek-chat`；要更强可切 `deepseek-reasoner`，但延迟与成本更高）、
`GUIDE_LLM_TIMEOUT_S`。

**为什么默认 `deepseek-chat` 而不是 `reasoner`**：讲解生成是「受约束改写」，不是推理题；
`reasoner` 的思维链对 M3/M4 没有帮助，却把首字延迟推高（`28` M7 ≤1.5s）。

## 4. 错误码（全部 fail-closed）

| 码 | HTTP | 含义 | 处置 |
|---|---|---|---|
| `narrative_invalid_audience` / `narrative_invalid_target_seconds` | 422 | 入参非法 | 调用方修 |
| `narrative_no_facts` | 422 | 展品没有 `facts` | 内容包补内容 |
| `narrative_invalid_json` | 502 | 模型没返回可解析 JSON | 重跑；持续失败说明提示词/模型不匹配 |
| `narrative_empty_response` | 502 | 空稿 | 重跑 |
| `narrative_no_claims` / `narrative_invalid_claims` | 502 | 没挂出处或结构不对 | 重跑 |
| `narrative_claim_unknown_ref` | 502 | 引用了白名单外的字段 | **整稿拒收**（编造出处） |
| `narrative_claim_uses_unknown` | 502 | 引用了 `unknowns` | **整稿拒收**（把不知道讲成知道） |
| `narrative_claim_text_mismatch` | 502 | 声称写过某句但稿里没有 | **整稿拒收** |
| `narrative_rejected` | 502 | 删句过多 / 留存不足 | 重跑或调受众参数 |
| `llm_credential_missing` | 503 | 网关侧无密钥 | 配 `DEEPSEEK_API_KEY` |
| `llm_timeout` / `llm_upstream_error` | 504 / 502 | 上游问题 | 重试；持续则看网关日志 |

## 5. 指标口径（**代理指标，不当自动验收**）

- `char_count`：去标点字数；`target_chars = target_seconds × 4.8`（2026-10-22 TTS 实测修正，
  原按 3.6 折算导致成音普遍短 20%）；`length_ok` 容差 ±25%。
- `claims_per_minute` = claims 数 / 估算时长；`m3_ok ≥ 6`（对齐 `28` M3）。
- `concrete_refs` / `m4_proxy_ok`：统计挂了 `decoration / appearance / technique / inscription /
  尺寸重量` 类字段的 claim 数 ≥2。**这是 M4「站在展柜前能看到的具体指认」的机械代理**，
  仍需人工复核 —— 报了数字不等于讲得好看。

## 6. 未做（有意，不假装）

1. **未跑真实模型**：本轮无 `DEEPSEEK_API_KEY`，33 项测试全离线。`28` 的验收（**3 件 × 3 受众出稿 +
   M3/M4 达标**）**尚未执行**，配好密钥后一条命令即可跑，但结论要等实跑。
2. **unknowns 检测是字面级**：只兜住「照抄 unknowns 措辞」；模型换说法绕过抓不到（属语义层，
   排在 `28` P1-2 评测脚本 + 人工复核）。
3. **数字核对有放行规则**：精确相等 / 取整到更粗的位（832.84 → 八百公斤）/ 差 ≤0.5。
   放行是为了口语化（「八百多公斤」），代价是「把 832 说成 840」这类错误抓不到。
4. **未接 TTS 与音频时长回填**：`estimated_seconds` 是字数折算，不是实测音长。
5. **未做多展品串联与转场**：那是 `28` P1-1（`tour.py`）。
