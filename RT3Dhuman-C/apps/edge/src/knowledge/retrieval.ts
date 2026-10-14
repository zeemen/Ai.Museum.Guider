/**
 * 在线检索(§5.2 六步中的 ②③④):FAQ 快道 → 实体直连 → 混合检索。
 * PoC 用 BM25(字符二元组分词)近似混合检索;正式部署替换为
 * dense(BGE-M3)+sparse RRF 融合,接口不变。
 */
import MiniSearch from 'minisearch';
import type { Exhibit, Faq, KnowledgeBase } from './loader.js';

export interface Chunk {
  id: string;
  title: string;
  text: string;
  source: string;
}

export interface ScoredChunk extends Chunk {
  score: number;
  /** 查询词覆盖率(0..1):事实锚定的置信门槛,低于阈值宁可拒答 */
  confidence: number;
}

/** 中文按字符二元组切词,拉丁按词切;检索与建索引共用 */
export function tokenizeZh(text: string): string[] {
  const tokens: string[] = [];
  const cjk = text.match(/[一-鿿]+/g) ?? [];
  for (const run of cjk) {
    if (run.length === 1) tokens.push(run);
    for (let i = 0; i < run.length - 1; i++) tokens.push(run.slice(i, i + 2));
  }
  const latin = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  tokens.push(...latin);
  return tokens;
}

/** 二元组 Dice 相似度(0..1):FAQ 快道的语义相似度代理 */
export function diceSimilarity(a: string, b: string): number {
  const ta = new Set(tokenizeZh(a));
  const tb = new Set(tokenizeZh(b));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

function normalize(text: string): string {
  return text.replace(/[\s,。?!、,.?!~〜嘛呀啊呢吧哦哈了的请问一下你好您好]/g, '');
}

export interface FastlaneHit {
  faq: Faq;
  score: number;
}

/** FAQ 预生成快道:命中即短路秒播 */
export function matchFastlane(query: string, faqs: Faq[], threshold: number): FastlaneHit | null {
  const q = normalize(query);
  if (q.length === 0) return null;
  let best: FastlaneHit | null = null;
  for (const faq of faqs) {
    const candidates = [faq.q, ...faq.variants];
    for (const c of candidates) {
      const cn = normalize(c);
      let score = diceSimilarity(q, cn);
      // 变体整体包含于问句(或反向)视为高置信命中
      if (cn.length >= 3 && (q.includes(cn) || cn.includes(q))) {
        score = Math.max(score, 0.9);
      }
      if (score >= threshold && (best === null || score > best.score)) {
        best = { faq, score };
      }
    }
  }
  return best;
}

/** 实体直连:展品名/别名命中直取实体卡 */
export function matchEntity(query: string, exhibits: Exhibit[]): Exhibit | null {
  const q = normalize(query);
  let best: { exhibit: Exhibit; len: number } | null = null;
  for (const ex of exhibits) {
    for (const alias of [ex.name.replace(/\(.+?\)/g, ''), ...ex.aliases]) {
      const a = normalize(alias);
      if (a.length >= 2 && q.includes(a)) {
        if (best === null || a.length > best.len) best = { exhibit: ex, len: a.length };
      }
    }
  }
  return best?.exhibit ?? null;
}

export class Retriever {
  private index: MiniSearch<Chunk>;
  private chunks = new Map<string, Chunk>();

  constructor(kb: KnowledgeBase) {
    this.index = new MiniSearch<Chunk>({
      fields: ['title', 'text'],
      storeFields: ['id'],
      tokenize: tokenizeZh,
      searchOptions: { boost: { title: 2 }, combineWith: 'OR' },
    });
    this.buildChunks(kb);
    this.index.addAll([...this.chunks.values()]);
  }

  private addChunk(chunk: Chunk): void {
    this.chunks.set(chunk.id, chunk);
  }

  private buildChunks(kb: KnowledgeBase): void {
    this.addChunk({ id: 'museum#overview', title: kb.museum.name, text: kb.museum.overview, source: 'museum' });
    this.addChunk({ id: 'museum#hours', title: '开放时间', text: kb.museum.hours, source: 'museum' });
    this.addChunk({ id: 'museum#ticket', title: '门票预约', text: kb.museum.ticket, source: 'museum' });
    for (const z of kb.zones) {
      this.addChunk({ id: `${z.id}#summary`, title: z.name, text: z.summary, source: 'zone' });
    }
    for (const ex of kb.exhibits) {
      this.addChunk({ id: `${ex.id}#detail`, title: `${ex.name} ${ex.aliases.join(' ')}`, text: ex.detail, source: 'exhibit' });
      if (ex.story) {
        this.addChunk({ id: `${ex.id}#story`, title: `${ex.name} 故事`, text: ex.story, source: 'exhibit' });
      }
    }
    for (const s of kb.services) {
      this.addChunk({ id: `${s.id}#note`, title: s.name, text: `${s.name},${s.note}`, source: 'service' });
    }
    for (const r of kb.routes) {
      this.addChunk({ id: `${r.id}#desc`, title: r.name, text: r.desc, source: 'route' });
    }
    for (const f of kb.faqs) {
      this.addChunk({ id: `${f.id}#a`, title: f.q, text: f.a, source: 'faq' });
    }
  }

  /** 混合检索 + 归一化重排,返回 topN(空结果强制走降级,检索契约) */
  retrieve(query: string, topK: number, keep: number): ScoredChunk[] {
    const hits = this.index.search(query).slice(0, topK);
    if (hits.length === 0) return [];
    const maxScore = hits[0].score || 1;
    const qTokens = new Set(tokenizeZh(query));
    return hits.slice(0, keep).map((h) => {
      const chunk = this.chunks.get(String(h.id))!;
      const cTokens = new Set(tokenizeZh(`${chunk.title} ${chunk.text}`));
      let matched = 0;
      for (const t of qTokens) if (cTokens.has(t)) matched++;
      const confidence = qTokens.size === 0 ? 0 : matched / qTokens.size;
      return { ...chunk, score: h.score / maxScore, confidence };
    });
  }

  getChunk(id: string): Chunk | undefined {
    return this.chunks.get(id);
  }
}
