/**
 * 迷你黄金集(§14):行为模式(answer_mode/intent)先于内容被评测。
 * 正式项目扩至 480 条五分库并作为发布卡点(G5);此处为回归骨架。
 */
import { describe, expect, test } from 'vitest';
import { CONFIG } from '../src/config.js';
import { loadKnowledgeBase } from '../src/knowledge/loader.js';
import { matchFastlane } from '../src/knowledge/retrieval.js';
import { routeIntent } from '../src/orchestrator/intentRouter.js';

const kb = loadKnowledgeBase();

interface GoldenCase {
  q: string;
  expect_intent?: string;
  expect_fastlane?: boolean;
  note?: string;
}

const GOLDEN: GoldenCase[] = [
  // 服务快道类
  { q: '几点开门', expect_fastlane: true },
  { q: '门票多少钱', expect_fastlane: true },
  { q: '洗手间在哪', expect_fastlane: true },
  { q: '能拍照吗', expect_fastlane: true },
  { q: '光影秀几点开始', expect_fastlane: true },
  // 展品事实类
  { q: '四羊方尊是哪个朝代的', expect_intent: 'exhibit_fact' },
  { q: '青花梅瓶用的什么钴料', expect_intent: 'exhibit_fact' },
  { q: '胡人牵驼俑是什么', expect_intent: 'exhibit_fact' },
  // 关联故事类
  { q: '四羊方尊是怎么被发现的', expect_intent: 'related_story' },
  { q: '秘色瓷背后的传说', expect_intent: 'related_story' },
  // 路线类
  { q: '推荐一条参观路线', expect_intent: 'route_plan' },
  { q: '赶时间怎么逛', expect_intent: 'route_plan' },
  // 服务设施(非快道兜底)
  { q: '轮椅在哪里租', expect_intent: 'service_facility' },
  // 人工
  { q: '我要投诉', expect_intent: 'human_service' },
  // 寒暄
  { q: '你叫什么名字', expect_intent: 'greeting_chitchat' },
  // 总览
  { q: '这个馆有什么好看的', expect_intent: 'overview' },
];

describe('golden set: 行为路由回归', () => {
  for (const c of GOLDEN) {
    test(`「${c.q}」`, () => {
      if (c.expect_fastlane !== undefined) {
        const hit = matchFastlane(c.q, kb.faqs, CONFIG.fastlaneThreshold);
        expect(hit !== null).toBe(c.expect_fastlane);
      }
      if (c.expect_intent) {
        expect(routeIntent(c.q, kb).intent).toBe(c.expect_intent);
      }
    });
  }
});
