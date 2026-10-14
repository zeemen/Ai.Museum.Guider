/**
 * 流式分句(§3.1 ①):首句 ≤20 字优先出,后续按标点 8–24 字切,
 * 保证 TTS 小块输出、边生成边播。
 */
import { CONFIG } from '../config.js';

const HARD_PUNCT = /[。!?!?;;]/;
const SOFT_PUNCT = /[,,、::]/;

export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let buf = '';
  for (const ch of text) {
    buf += ch;
    const limit = sentences.length === 0 ? CONFIG.firstSentenceMaxChars : CONFIG.sentenceMaxChars;
    if (HARD_PUNCT.test(ch) || (SOFT_PUNCT.test(ch) && buf.length >= 8) || buf.length >= limit) {
      const trimmed = buf.trim();
      if (trimmed.length > 0) sentences.push(trimmed);
      buf = '';
    }
  }
  const rest = buf.trim();
  if (rest.length > 0) sentences.push(rest);
  return sentences;
}

/** 增量分句器:LLM 流式 token 喂入,凑满一句立即产出 */
export class StreamingSplitter {
  private buf = '';
  private emitted = 0;

  push(delta: string): string[] {
    this.buf += delta;
    const out: string[] = [];
    let cut = -1;
    for (let i = 0; i < this.buf.length; i++) {
      const ch = this.buf[i];
      const limit = this.emitted === 0 ? CONFIG.firstSentenceMaxChars : CONFIG.sentenceMaxChars;
      if (HARD_PUNCT.test(ch) || (SOFT_PUNCT.test(ch) && i + 1 >= 8) || i + 1 >= limit) {
        cut = i;
        const sentence = this.buf.slice(0, cut + 1).trim();
        if (sentence.length > 0) {
          out.push(sentence);
          this.emitted++;
        }
        this.buf = this.buf.slice(cut + 1);
        i = -1;
        cut = -1;
      }
    }
    return out;
  }

  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    if (rest.length > 0) {
      this.emitted++;
      return [rest];
    }
    return [];
  }
}

/** 文本规范化(TTS 前端最小实现):去掉不可朗读符号,禁止 Markdown 进 TTS */
export function normalizeForTts(text: string): string {
  return text
    .replace(/[*#`>\-_\[\]()【】()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
