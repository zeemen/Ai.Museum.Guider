/**
 * 意图路由(§1.3 九类,每类走专属通道)。
 * 查询理解全程无 LLM:关键词规则 + 实体命中,失败不猜测(交 clarify)。
 */
import type { IntentId } from '@rt3d/protocol';
import type { KnowledgeBase } from '../knowledge/loader.js';
import { matchEntity } from '../knowledge/retrieval.js';

export interface IntentResult {
  intent: IntentId;
  entityId?: string;
}

const RULES: Array<{ intent: IntentId; keywords: string[] }> = [
  { intent: 'human_service', keywords: ['人工', '工作人员', '投诉', '求助', '找个人'] },
  {
    intent: 'route_plan',
    keywords: ['路线', '怎么逛', '怎么参观', '参观顺序', '先看什么', '带我逛', '导览路线', '规划'],
  },
  {
    intent: 'service_facility',
    keywords: ['卫生间', '洗手间', '厕所', '寄存', '轮椅', '婴儿车', '母婴', '饮水', '喝水', '休息区', '电梯', '商店', '文创', '纪念品', '门票', '预约', '开门', '闭馆', '开放时间', '停车', '服务台', '拍照'],
  },
  { intent: 'media_control', keywords: ['播放', '打开地图', '看地图', '暂停', '停止播放', '放视频', '大屏'] },
  { intent: 'related_story', keywords: ['故事', '来历', '传说', '背后', '为什么叫', '发现', '出土', '挖'] },
  { intent: 'overview', keywords: ['介绍一下博物馆', '这个馆', '有哪些展厅', '有什么展览', '镇馆之宝', '有什么好看'] },
  { intent: 'greeting_chitchat', keywords: ['你好', '您好', '你是谁', '你叫什么', '再见', '拜拜', '谢谢', '早上好', '下午好', '可爱', '厉害'] },
];

export function routeIntent(query: string, kb: KnowledgeBase): IntentResult {
  const entity = matchEntity(query, kb.exhibits);

  for (const rule of RULES) {
    if (rule.keywords.some((k) => query.includes(k))) {
      // 命中实体时,故事/事实优先于寒暄类规则
      if (entity && (rule.intent === 'greeting_chitchat' || rule.intent === 'overview')) {
        break;
      }
      return { intent: rule.intent, entityId: entity?.id };
    }
  }

  if (entity) {
    const wantsStory = ['故事', '来历', '传说', '背后', '发现', '出土', '挖'].some((k) => query.includes(k));
    return { intent: wantsStory ? 'related_story' : 'exhibit_fact', entityId: entity.id };
  }

  // 无实体、无规则命中:交给检索层判断,标记为展项事实类兜底
  return { intent: 'exhibit_fact' };
}
