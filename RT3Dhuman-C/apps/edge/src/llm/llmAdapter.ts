/**
 * LLM 适配层(D3 双模型路由的云端侧)。
 * 受约束生成:只依据注入材料回答,先给结论、短句口播、输出情绪标签。
 * 未配置 API Key 时编排层自动走检索直答降级,不依赖本模块。
 */
import type { EmotionId } from '@rt3d/protocol';
import { EMOTIONS } from '@rt3d/protocol';
import { CONFIG } from '../config.js';
import type { ScoredChunk } from '../knowledge/retrieval.js';

export interface LlmStreamResult {
  /** 逐段文本(已剥离情绪标签) */
  stream: AsyncIterable<string>;
  /** 情绪标签解析完成后 resolve(默认 neutral) */
  emotion: Promise<EmotionId>;
}

export interface LlmAdapter {
  readonly available: boolean;
  generate(query: string, chunks: ScoredChunk[], signal: AbortSignal): LlmStreamResult;
}

const SYSTEM_PROMPT = `你是展馆数字讲解员"博小知"。规则:
1. 只依据【资料】回答,资料没有的信息一律回答"这个我需要再核实",禁止编造年代、数字、地点。
2. 先给结论,再补充一句细节;总共不超过3句话,每句不超过24个字,口语化,可直接朗读。
3. 禁止使用 Markdown、序号、括号注音。
4. 第一行先单独输出情绪标签,格式:<emo=happy>,可选:neutral/happy/curious/thinking/sorry/welcome,然后换行输出正文。`;

function buildUserPrompt(query: string, chunks: ScoredChunk[]): string {
  const material = chunks.map((c, i) => `[${i + 1}] ${c.title}:${c.text}`).join('\n');
  return `【资料】\n${material}\n\n【观众提问】${query}`;
}

/** 解析 SSE 流中的 <emo=xxx> 头并转发正文 */
export class QwenLlm implements LlmAdapter {
  get available(): boolean {
    return CONFIG.llm.apiKey.length > 0;
  }

  generate(query: string, chunks: ScoredChunk[], signal: AbortSignal): LlmStreamResult {
    let resolveEmotion!: (e: EmotionId) => void;
    const emotion = new Promise<EmotionId>((res) => {
      resolveEmotion = res;
    });

    const stream = (async function* (): AsyncGenerator<string> {
      const resp = await fetch(`${CONFIG.llm.baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${CONFIG.llm.apiKey}`,
        },
        body: JSON.stringify({
          model: CONFIG.llm.model,
          stream: true,
          max_tokens: CONFIG.llm.maxTokens,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: buildUserPrompt(query, chunks) },
          ],
        }),
      });
      if (!resp.ok || !resp.body) {
        resolveEmotion('neutral');
        throw new Error(`LLM HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let sseBuf = '';
      let head = '';
      let headDone = false;

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuf += decoder.decode(value, { stream: true });
          const lines = sseBuf.split('\n');
          sseBuf = lines.pop() ?? '';
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (data === '[DONE]') continue;
            let delta = '';
            try {
              const json = JSON.parse(data) as { choices?: Array<{ delta?: { content?: string } }> };
              delta = json.choices?.[0]?.delta?.content ?? '';
            } catch {
              continue;
            }
            if (delta.length === 0) continue;
            if (!headDone) {
              head += delta;
              const m = head.match(/<emo=([a-z]+)>\s*/);
              if (m) {
                const emo = EMOTIONS.includes(m[1] as EmotionId) ? (m[1] as EmotionId) : 'neutral';
                resolveEmotion(emo);
                headDone = true;
                const rest = head.slice((m.index ?? 0) + m[0].length);
                if (rest.length > 0) yield rest;
              } else if (head.length > 24) {
                // 模型没按格式给标签:整段当正文
                resolveEmotion('neutral');
                headDone = true;
                yield head;
              }
            } else {
              yield delta;
            }
          }
        }
        if (!headDone && head.length > 0) {
          resolveEmotion('neutral');
          yield head;
        }
        resolveEmotion('neutral');
      } finally {
        reader.releaseLock();
      }
    })();

    return { stream, emotion };
  }
}

export function createLlm(): LlmAdapter {
  return new QwenLlm();
}
