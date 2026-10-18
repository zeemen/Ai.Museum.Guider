/**
 * 三种方言的请求构造 / 响应归一化（08 §三十）。
 *
 *  - openai    ：OpenAI 兼容协议。覆盖 DeepSeek、豆包方舟、vLLM、Ollama、千问兼容模式。
 *  - dashscope ：千问原生（/services/aigc/text-generation/generation 等）。
 *  - mock      ：不出网，供测试与演示；行为确定，便于断言。
 *
 * 设计约束：方言只负责"翻译报文"，不发请求、不做重试、不吞错误 ——
 * 这些属于 gateway 层，避免方言之间行为漂移。
 */

import { ModelGatewayError } from './registry.js';

const trimSlash = (s) => (s || '').replace(/\/+$/, '');

/** 统一 messages 形态：允许直接给 prompt 字符串 */
export function toMessages(req) {
  if (Array.isArray(req.messages) && req.messages.length > 0) return req.messages;
  if (typeof req.prompt === 'string' && req.prompt.length > 0) {
    return req.system ? [{ role: 'system', content: req.system }, { role: 'user', content: req.prompt }]
      : [{ role: 'user', content: req.prompt }];
  }
  throw new ModelGatewayError('request_invalid', '必须提供 messages 或 prompt。');
}

function authHeaders(instance) {
  const h = { 'content-type': 'application/json' };
  if (instance.apiKey) h.authorization = `Bearer ${instance.apiKey}`;
  return h;
}

/* ------------------------------------------------------------------ openai */

export const openaiDialect = {
  name: 'openai',

  buildGenerate(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/chat/completions`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({
          model: instance.model,
          messages: toMessages(req),
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
          ...(req.stop ? { stop: req.stop } : {}),
        }),
      },
    };
  },

  parseGenerate(json) {
    const choice = json?.choices?.[0];
    const text = choice?.message?.content;
    if (typeof text !== 'string') {
      throw new ModelGatewayError('response_invalid', 'openai 响应缺少 choices[0].message.content。', { raw: json });
    }
    return {
      text,
      finishReason: choice.finish_reason ?? null,
      usage: normalizeOpenAIUsage(json.usage),
      raw: json,
    };
  },

  buildStream(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/chat/completions`,
      init: {
        method: 'POST',
        headers: { ...authHeaders(instance), accept: 'text/event-stream' },
        body: JSON.stringify({
          model: instance.model,
          messages: toMessages(req),
          stream: true,
          ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
          ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
        }),
      },
    };
  },

  parseStreamEvent(json) {
    const choice = json?.choices?.[0];
    const delta = choice?.delta?.content;
    return {
      delta: typeof delta === 'string' ? delta : '',
      done: choice?.finish_reason != null,
      finishReason: choice?.finish_reason ?? null,
      usage: json?.usage ? normalizeOpenAIUsage(json.usage) : null,
    };
  },

  buildEmbed(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/embeddings`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({ model: instance.model, input: req.input }),
      },
    };
  },

  parseEmbed(json) {
    if (!Array.isArray(json?.data)) {
      throw new ModelGatewayError('response_invalid', 'openai embed 响应缺少 data 数组。', { raw: json });
    }
    return {
      vectors: json.data.map((d) => d.embedding),
      dim: json.data[0]?.embedding?.length ?? 0,
      usage: normalizeOpenAIUsage(json.usage),
      raw: json,
    };
  },

  buildVision(instance, req) {
    const content = [];
    if (req.prompt) content.push({ type: 'text', text: req.prompt });
    for (const url of req.images || []) content.push({ type: 'image_url', image_url: { url } });
    return {
      url: `${trimSlash(instance.baseUrl)}/chat/completions`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({
          model: instance.model,
          messages: [...(req.system ? [{ role: 'system', content: req.system }] : []),
            { role: 'user', content }],
          ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
        }),
      },
    };
  },
};

function normalizeOpenAIUsage(u) {
  if (!u) return null;
  return {
    input_tokens: u.prompt_tokens ?? 0,
    output_tokens: u.completion_tokens ?? 0,
    total_tokens: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
  };
}

/* --------------------------------------------------------------- dashscope */

export const dashscopeDialect = {
  name: 'dashscope',

  buildGenerate(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/services/aigc/text-generation/generation`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({
          model: instance.model,
          input: { messages: toMessages(req) },
          parameters: {
            result_format: 'message',
            ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
            ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
          },
        }),
      },
    };
  },

  parseGenerate(json) {
    const out = json?.output;
    const text = out?.choices?.[0]?.message?.content ?? out?.text;
    if (typeof text !== 'string') {
      throw new ModelGatewayError('response_invalid', 'dashscope 响应缺少 output.choices[0].message.content。', { raw: json });
    }
    return {
      text,
      finishReason: out?.choices?.[0]?.finish_reason ?? null,
      usage: {
        input_tokens: json?.usage?.input_tokens ?? 0,
        output_tokens: json?.usage?.output_tokens ?? 0,
        total_tokens: (json?.usage?.input_tokens ?? 0) + (json?.usage?.output_tokens ?? 0),
      },
      requestId: json?.request_id ?? null,
      raw: json,
    };
  },

  buildStream(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/services/aigc/text-generation/generation`,
      init: {
        method: 'POST',
        headers: { ...authHeaders(instance), accept: 'text/event-stream', 'X-DashScope-SSE': 'enable' },
        body: JSON.stringify({
          model: instance.model,
          input: { messages: toMessages(req) },
          parameters: {
            result_format: 'message',
            incremental_output: true,
            ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
            ...(req.max_tokens !== undefined ? { max_tokens: req.max_tokens } : {}),
          },
        }),
      },
    };
  },

  parseStreamEvent(json) {
    const choice = json?.output?.choices?.[0];
    return {
      delta: choice?.message?.content ?? json?.output?.text ?? '',
      done: choice?.finish_reason != null,
      finishReason: choice?.finish_reason ?? null,
      usage: json?.usage
        ? {
          input_tokens: json.usage.input_tokens ?? 0,
          output_tokens: json.usage.output_tokens ?? 0,
          total_tokens: (json.usage.input_tokens ?? 0) + (json.usage.output_tokens ?? 0),
        }
        : null,
    };
  },

  buildEmbed(instance, req) {
    const texts = Array.isArray(req.input) ? req.input : [req.input];
    return {
      url: `${trimSlash(instance.baseUrl)}/services/embeddings/text-embedding/text-embedding`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({ model: instance.model, input: { texts } }),
      },
    };
  },

  parseEmbed(json) {
    const list = json?.output?.embeddings;
    if (!Array.isArray(list)) {
      throw new ModelGatewayError('response_invalid', 'dashscope embed 响应缺少 output.embeddings。', { raw: json });
    }
    const ordered = [...list].sort((a, b) => (a.text_index ?? 0) - (b.text_index ?? 0));
    return {
      vectors: ordered.map((e) => e.embedding),
      dim: ordered[0]?.embedding?.length ?? 0,
      usage: { input_tokens: json?.usage?.tokens ?? 0, output_tokens: 0, total_tokens: json?.usage?.tokens ?? 0 },
      raw: json,
    };
  },

  buildRerank(instance, req) {
    return {
      url: `${trimSlash(instance.baseUrl)}/services/rerank/text-rerank/text-rerank`,
      init: {
        method: 'POST',
        headers: authHeaders(instance),
        body: JSON.stringify({
          model: instance.model,
          input: { query: req.query, documents: req.documents },
          parameters: { return_documents: false, ...(req.top_n ? { top_n: req.top_n } : {}) },
        }),
      },
    };
  },

  parseRerank(json) {
    const results = json?.output?.results;
    if (!Array.isArray(results)) {
      throw new ModelGatewayError('response_invalid', 'dashscope rerank 响应缺少 output.results。', { raw: json });
    }
    return {
      results: results.map((r) => ({ index: r.index, score: r.relevance_score })),
      usage: { input_tokens: json?.usage?.total_tokens ?? 0, output_tokens: 0, total_tokens: json?.usage?.total_tokens ?? 0 },
      raw: json,
    };
  },

  buildVision(instance, req) {
    const content = [];
    if (req.prompt) content.push({ text: req.prompt });
    for (const url of req.images || []) content.push({ image: url });
    return openaiLikeVision(instance, content, req);
  },
};

function openaiLikeVision(instance, content, req) {
  return {
    url: `${trimSlash(instance.baseUrl)}/services/aigc/text-generation/generation`,
    init: {
      method: 'POST',
      headers: authHeaders(instance),
      body: JSON.stringify({
        model: instance.model,
        input: { messages: [...(req.system ? [{ role: 'system', content: req.system }] : []),
          { role: 'user', content }] },
        parameters: { result_format: 'message' },
      }),
    },
  };
}

/* -------------------------------------------------------------------- mock */

export const mockDialect = {
  name: 'mock',

  buildGenerate(instance, req) {
    const text = `[mock:${instance.model}] ${typeof req.prompt === 'string' ? req.prompt : JSON.stringify(toMessages(req))}`;
    return {
      url: 'mock://generate',
      init: { method: 'POST', headers: {}, body: JSON.stringify({ text }) },
      mockBody: { choices: [{ message: { content: text }, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: text.length } },
    };
  },

  parseGenerate: openaiDialect.parseGenerate,

  buildStream(instance, req) {
    const text = `[mock:${instance.model}] ${typeof req.prompt === 'string' ? req.prompt : ''}`;
    const pieces = text.match(/.{1,8}/gs) || [''];
    return {
      url: 'mock://stream',
      init: { method: 'POST', headers: {}, body: '' },
      mockChunks: [
        ...pieces.map((p) => ({ choices: [{ delta: { content: p } }] })),
        { choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 8, completion_tokens: text.length } },
      ],
    };
  },

  parseStreamEvent: openaiDialect.parseStreamEvent,

  buildEmbed(instance, req) {
    const texts = Array.isArray(req.input) ? req.input : [req.input];
    const vectors = texts.map((t, i) => [i + 1, String(t).length, 0.5]);
    return {
      url: 'mock://embed',
      init: { method: 'POST', headers: {}, body: '' },
      mockBody: { data: vectors.map((v) => ({ embedding: v })), usage: { prompt_tokens: texts.length, total_tokens: texts.length } },
    };
  },

  parseEmbed: openaiDialect.parseEmbed,

  buildRerank(instance, req) {
    const docs = req.documents || [];
    const results = docs.map((d, i) => ({ index: i, score: Number((1 - i * 0.1).toFixed(3)) }))
      .sort((a, b) => b.score - a.score);
    return {
      url: 'mock://rerank',
      init: { method: 'POST', headers: {}, body: '' },
      mockRerank: results,
    };
  },

  parseRerank(_json, mocked) {
    return { results: mocked, usage: { input_tokens: mocked.length, output_tokens: 0, total_tokens: mocked.length }, raw: null };
  },

  buildVision(instance, req) {
    const text = `[mock:${instance.model}] vision ${((req.images || []).length)} image(s)`;
    return {
      url: 'mock://vision',
      init: { method: 'POST', headers: {}, body: '' },
      mockBody: { choices: [{ message: { content: text }, finish_reason: 'stop' }] },
    };
  },
};

export const DIALECT_IMPL = Object.freeze({
  openai: openaiDialect,
  dashscope: dashscopeDialect,
  mock: mockDialect,
});
