# Model Gateway（多提供商接入）

> 上位依据：`08` §二十九 **Model Gateway**（统一 `generate / stream / embed / rerank / vision`，禁止业务代码直连厂商 SDK）、§三十 **Model Adapter**（首版至少 OpenAI-compatible / Qwen-compatible / Local OpenAI-compatible）。
> 任务来源：`10` §7 第 21 项「多提供商大模型接入（DeepSeek / 千问 / 豆包）—— 声明式 provider 切换与横向评测」。

## 1. 一句话

**换模型 = 改一行配置**；业务代码只认 `gateway.generate()`，永远不出现 `openai.chat()` / `qwen.xxx()` / `deepseek.xxx()`。

## 2. 文件

| 文件 | 职责 |
|---|---|
| `config/model-providers.json` | 声明式注册表（实例、方言、模型、密钥来源、能力、超时、故障转移） |
| `config/model-providers.schema.json` | 注册表 schema —— **配置级，不属 A 区冻结契约集**（A 区仍为 8 份） |
| `src/gateway/registry.js` | 加载 + 校验 + 实例解析 + 能力门禁 |
| `src/gateway/dialects.js` | 三种方言的报文构造与响应归一化（不发请求） |
| `src/gateway/model-gateway.js` | 统一接口、超时、重试、故障转移、事件 |
| `src/gateway/eval.js` | 跨 provider 横向评测与报告渲染 |
| `scripts/show-model-providers.mjs` | `npm run providers` |
| `scripts/run-model-eval.mjs` | `npm run eval` |

## 3. 三条机制约束（与 `deployment-profile` 同一条纪律）

1. **没有隐式默认**：`default: null` 时必须显式传 `instance`，否则抛 `instance_unspecified`。
   理由：LLM 提供商差异会直接体现在回答风格与合规边界上，"随便挑一个"是不可观测的行为漂移。
2. **故障转移必须预先声明**：只有写进 `failover` 的目标才会被尝试，且每次切换发 `failover` 事件。
   未声明 = 失败就失败，**不许偷偷换一家**把问题掩盖掉。
   另：**鉴权失败（401/403）与参数错误不跨 provider 兜底** —— 换家只会让配置错误更难发现。
3. **密钥只从环境变量读**：配置里出现明文密钥会在校验期被拒（`credential_source_missing`）。
   远端 provider 必须有 `api_key_env`；本地回环（`127.0.0.1`/`localhost`）可免。

## 4. 方言与实例

| 实例 | 方言 | 能力 | 密钥环境变量 |
|---|---|---|---|
| `deepseek-chat` | openai | generate, stream | `DEEPSEEK_API_KEY` |
| `deepseek-reasoner` | openai | generate, stream | `DEEPSEEK_API_KEY` |
| `qwen-plus` | dashscope | generate, stream | `DASHSCOPE_API_KEY` |
| `qwen-embedding` | dashscope | embed | `DASHSCOPE_API_KEY` |
| `doubao-pro` | openai | generate, stream | `ARK_API_KEY` + `DOUBAO_ENDPOINT_ID` |
| `local-vllm` | openai | generate, stream, embed | 免（回环） |
| `mock-fast` | mock | 全部 | 免 |

- **openai** 覆盖：DeepSeek、豆包方舟、vLLM、Ollama、千问兼容模式。
- **dashscope**：千问原生（`/services/aigc/text-generation/generation`、`/services/embeddings/...`、`/services/rerank/...`）。
- **mock**：不出网，行为确定，供 CI 与离线演示 —— **不得**用 mock 结论做模型选型。

`model_env` 用于模型名必须从环境取的情况（豆包的推理接入点 `ep-xxx` 就是这一类）。

## 5. 用法

```js
import { loadRegistry } from './src/gateway/registry.js';
import { createModelGateway } from './src/gateway/model-gateway.js';

const gateway = createModelGateway({
  registry: loadRegistry(),
  onEvent: (type, payload) => logger.info({ type, ...payload }), // retry / failover / call
});

// 非流式
const { text, usage, trace } = await gateway.generate({
  instance: 'qwen-plus',           // 省略则用 registry.default（本项目默认为 null）
  system: '你是博物馆导览员，回答不超过三句。',
  prompt: '这件青铜器是哪个年代的？',
  temperature: 0.3,
  max_tokens: 200,
});

// 流式（逐段吐字，供 TTS 分段合成）
for await (const evt of gateway.stream({ instance: 'deepseek-chat', prompt: '介绍一下这个展厅' })) {
  if (evt.type === 'delta') tts.push(evt.delta);
  if (evt.type === 'done') metrics.record(evt.trace, evt.usage);
}

// 向量与重排
const { vectors } = await gateway.embed({ instance: 'qwen-embedding', input: ['青铜器', '陶器'] });
const { results } = await gateway.rerank({ instance: 'mock-fast', query: '年代', documents: ['...', '...'] });
```

## 6. 错误码（稳定标识，供日志聚合与告警）

| 码 | 含义 | 是否会重试 | 是否会 failover |
|---|---|---|---|
| `registry_invalid` / `registry_unreadable` | 注册表非法或读不到 | — | — |
| `default_not_found` / `provider_not_found` | 实例不存在 | — | — |
| `instance_unspecified` | `default=null` 且未指定实例 | — | — |
| `credential_missing` | 环境变量里没有密钥 | — | **否**（配置问题，就地暴露） |
| `model_unresolved` | `model_env` 未设置 | — | — |
| `capability_unsupported` | 该实例未声明此能力 | — | — |
| `transport_timeout` / `transport_failed` | 网络层失败 | 是 | 是（若已声明） |
| `provider_http_error` | 4xx/5xx；429 与 5xx 可重试 | 视状态码 | 是（若已声明） |
| `provider_unauthorized` | 401/403 | 否 | **否** |
| `response_not_json` / `response_invalid` | 响应体不合预期 | 否 | 否 |

## 7. 横向评测

```bash
npm run eval                                   # 自动选"配了密钥的远端 provider"，都没配则退到 mock-fast
npm run eval -- --instances deepseek-chat,qwen-plus --repeats 3
npm run eval -- --instances mock-fast          # 只验证链路
```

产出 `docs/evaluation/model-eval-<时间戳>.{json,md}`：

- **成功率 / P50 / P95 / P99**：直接对齐 TTFMA 预算（P50 ≤1.2s / P95 ≤2.0s）；
- **平均输出 token**：换算成本；
- **错误分布**：区分"模型不行"与"配置不对"；
- **内容漂移**：以第一个实例为参照的 2-gram Jaccard 相似度 —— 用于判断两家能否互为备份（相似度高 ≠ 质量好，只说明可替换性）。

`configFingerprint` 记录本轮比的是哪份配置，避免"结论对不上是因为配置改了"。

## 8. 新增一个 provider

1. 在 `config/model-providers.json` 的 `providers` 里加一项（`dialect` 必须是 `openai` / `dashscope` / `mock`）；
2. 需要跨家兜底就把目标写进 `failover`（**不允许成环**，`deepseek-chat → qwen-plus` 是允许的，互相指向会被拒）；
3. 跑 `npm run providers` 确认校验通过、密钥变量名对；
4. 跑 `npm test`（`test/model-gateway.test.js` 覆盖了上述全部约束）。

若新厂商协议不属于已有方言 → 在 `src/gateway/dialects.js` 新增一个方言实现（`buildGenerate / parseGenerate / buildStream / parseStreamEvent / buildEmbed / parseEmbed`），**不要**在业务层写 if-else 区分厂商。

## 9. 未做（有意）

- **未接真实密钥做联调**：本轮无 `DEEPSEEK_API_KEY` / `DASHSCOPE_API_KEY` / `ARK_API_KEY`，所有用例走注入式 transport 与 mock，**没有真实模型延迟与质量数据**。配好密钥后 `npm run eval -- --instances ...` 即可得到基线，报告里会写明"仅 mock / 含真实 provider"。
- **未做语义缓存与配额治理**：属 `08` §Policy 层的后续项，不在本轮范围。
- **未做多模态输入的图片上传链路**：`vision()` 只接受 URL 形式的图片。

## 10. 本机 HTTP 桥（供 B 区调用）

> 依据：`28` §4 —— **LLM 接入复用 A 区网关，B 区通过 HTTP 调它，不在 B 区另建供应商抽象**。
> 桥只做协议转换：注册表 / 方言 / 重试 / failover / 密钥读取**全部仍归网关**，桥里不复制任何 provider 逻辑。

```bash
DEEPSEEK_API_KEY=sk-xxx npm run gateway:serve            # 127.0.0.1:8099，无令牌
MODEL_GATEWAY_TOKEN=xxx npm run gateway:serve -- --host 0.0.0.0 --port 8099
```

| 端点 | 用途 |
|---|---|
| `POST /v1/generate` | 入参 `{instance, system?, prompt?, messages?, temperature?, max_tokens?}`；出参 `{text, usage, trace, servedInMs}` |
| `GET /v1/instances` | 实例清单（**只报 `requires_key`，不含密钥**）+ 配置指纹 |
| `GET /healthz` | 存活 + 指纹 + `default` |

**四条纪律**

1. 默认只绑 `127.0.0.1`；绑非回环地址时**没配 `MODEL_GATEWAY_TOKEN` 直接拒绝启动**（不给「先跑起来再说」的机会）；
2. 错误码**原样透传**：`provider_not_found` → 400、`transport_timeout` → 504、`provider_unauthorized` / 其它上游失败 → 502。
   把「密钥没配」折叠成 500 会让排查方向直接跑偏；
3. 请求体上限 256KB；**不记录 prompt 内容**（含观众提问，属个人信息），只记 instance / 延迟 / token 数；
4. 启动横幅只打印「密钥变量配了没」，**不打印密钥**。

启动横幅会直接点明当前导览实例的密钥状态：

```
导览实例  deepseek-chat → deepseek-chat [openai]
密钥      DEEPSEEK_API_KEY 未配置（调用会返回 credential_missing）
```

测试：`test/model-gateway-server.test.js`（9 项，走 `mock-fast`，不出网）。
