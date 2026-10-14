import { describe, expect, test } from 'vitest';
import { loadKnowledgeBase } from '../src/knowledge/loader.js';
import { diceSimilarity, matchEntity, matchFastlane, Retriever, tokenizeZh } from '../src/knowledge/retrieval.js';
import { CONFIG } from '../src/config.js';

const kb = loadKnowledgeBase();
const retriever = new Retriever(kb);

describe('tokenizeZh', () => {
  test('splits Chinese into bigrams and latin into words', () => {
    const tokens = tokenizeZh('四羊方尊abc');
    expect(tokens).toContain('四羊');
    expect(tokens).toContain('方尊');
    expect(tokens).toContain('abc');
  });
});

describe('FAQ fastlane (预生成快道)', () => {
  test('hits opening-hours FAQ from paraphrase', () => {
    const hit = matchFastlane('请问你们几点闭馆呀', kb.faqs, CONFIG.fastlaneThreshold);
    expect(hit?.faq.id).toBe('faq-hours');
  });

  test('hits restroom FAQ', () => {
    const hit = matchFastlane('卫生间在哪里', kb.faqs, CONFIG.fastlaneThreshold);
    expect(hit?.faq.id).toBe('faq-restroom');
  });

  test('does not hit for unrelated query', () => {
    const hit = matchFastlane('青铜器的铸造工艺是什么', kb.faqs, CONFIG.fastlaneThreshold);
    expect(hit).toBeNull();
  });
});

describe('entity direct (实体直连)', () => {
  test('matches exhibit by alias', () => {
    expect(matchEntity('给我讲讲四羊方尊', kb.exhibits)?.id).toBe('exh-A12');
  });
  test('matches longest alias when overlapping', () => {
    expect(matchEntity('越窑青瓷莲花碗好看吗', kb.exhibits)?.id).toBe('exh-B07');
  });
  test('returns null when no entity', () => {
    expect(matchEntity('今天天气怎么样', kb.exhibits)).toBeNull();
  });
});

describe('hybrid retrieval (混合检索)', () => {
  test('finds bronze exhibit chunks for craft question', () => {
    const chunks = retriever.retrieve('青铜铸造工艺 分铸法', CONFIG.retrievalTopK, CONFIG.rerankKeep);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks[0].id.startsWith('exh-A12')).toBe(true);
  });

  test('empty result for out-of-domain query triggers降级', () => {
    const chunks = retriever.retrieve('股票行情走势', CONFIG.retrievalTopK, CONFIG.rerankKeep);
    const lowConfidence = chunks.length === 0 || chunks[0].confidence < CONFIG.retrievalMinScore;
    expect(lowConfidence).toBe(true);
  });

  test('confidence reflects query coverage', () => {
    const chunks = retriever.retrieve('秘色瓷 法门寺', CONFIG.retrievalTopK, CONFIG.rerankKeep);
    expect(chunks[0].confidence).toBeGreaterThan(0.3);
  });
});

describe('diceSimilarity', () => {
  test('identical strings score 1', () => {
    expect(diceSimilarity('开放时间', '开放时间')).toBe(1);
  });
  test('disjoint strings score 0', () => {
    expect(diceSimilarity('开放时间', '青铜器')).toBe(0);
  });
});
