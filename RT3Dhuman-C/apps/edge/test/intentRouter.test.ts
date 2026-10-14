import { describe, expect, test } from 'vitest';
import { loadKnowledgeBase } from '../src/knowledge/loader.js';
import { routeIntent } from '../src/orchestrator/intentRouter.js';

const kb = loadKnowledgeBase();

describe('intent router (九类意图路由)', () => {
  test.each([
    ['你好呀', 'greeting_chitchat'],
    ['你是谁', 'greeting_chitchat'],
    ['帮我规划一条参观路线', 'route_plan'],
    ['时间不多,怎么逛比较好', 'route_plan'],
    ['卫生间在哪里', 'service_facility'],
    ['可以拍照吗', 'service_facility'],
    ['打开地图', 'media_control'],
    ['我要找工作人员', 'human_service'],
    ['这个馆有哪些展厅', 'overview'],
  ] as const)('"%s" → %s', (query, expected) => {
    expect(routeIntent(query, kb).intent).toBe(expected);
  });

  test('exhibit entity → exhibit_fact with entityId', () => {
    const r = routeIntent('四羊方尊是什么年代的', kb);
    expect(r.intent).toBe('exhibit_fact');
    expect(r.entityId).toBe('exh-A12');
  });

  test('story keywords + entity → related_story', () => {
    const r = routeIntent('四羊方尊背后有什么故事', kb);
    expect(r.intent).toBe('related_story');
    expect(r.entityId).toBe('exh-A12');
  });

  test('entity beats chitchat rule (实体优先)', () => {
    const r = routeIntent('你好,给我讲讲青花梅瓶', kb);
    expect(r.intent).toBe('exhibit_fact');
    expect(r.entityId).toBe('exh-B03');
  });
});
