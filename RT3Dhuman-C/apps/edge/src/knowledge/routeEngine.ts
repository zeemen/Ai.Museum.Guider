/** 路线引擎:只在馆方预设路线上做规则装配,LLM 不参与路线生成(§5.3) */
import type { KnowledgeBase, RoutePreset } from './loader.js';

export interface RouteAnswer {
  route: RoutePreset;
  speech: string;
}

const AUDIENCE_RULES: Array<{ keywords: string[]; routeId: string }> = [
  { keywords: ['孩子', '小朋友', '亲子', '儿童', '宝宝', '带娃'], routeId: 'route-family' },
  { keywords: ['时间不多', '赶时间', '半小时', '快速', '着急', '精华', '30分钟', '三十分钟'], routeId: 'route-express' },
  { keywords: ['第一次', '全部', '全览', '经典', '完整'], routeId: 'route-classic' },
];

export function planRoute(query: string, kb: KnowledgeBase): RouteAnswer {
  let route = kb.routes.find((r) => r.id === 'route-classic') ?? kb.routes[0];
  for (const rule of AUDIENCE_RULES) {
    if (rule.keywords.some((k) => query.includes(k))) {
      const found = kb.routes.find((r) => r.id === rule.routeId);
      if (found) {
        route = found;
        break;
      }
    }
  }
  const stops = route.stops
    .map((id) => kb.zones.find((z) => z.id === id)?.name)
    .filter((n): n is string => Boolean(n))
    .join('、');
  const speech = `为您推荐${route.name},全程约${route.duration_min}分钟。顺序是:${stops}。${route.desc}路线已经显示在大屏上了。`;
  return { route, speech };
}
