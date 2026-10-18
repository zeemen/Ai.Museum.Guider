#!/usr/bin/env node
/**
 * 打印部署档位清单 / 单个档位的装配结果。
 *
 * 用法：
 *   node scripts/show-deployment-profile.mjs            # 列出全部档位实例
 *   node scripts/show-deployment-profile.mjs DP-C       # 看单档的装配与体验差异
 *   node scripts/show-deployment-profile.mjs DP-C-cpu
 *
 * 用途：报价与交付时直接引用（对外口径 = A 区契约），也用于部署现场确认「这台机器属于哪档、差在哪」。
 */

import {
  PROFILE_IDS, listProfiles, resolveDeployment, DeploymentProfileError,
} from '../src/runtime/deployment-profile.js';

const AXIS_LABEL = Object.freeze({
  V1: '表情', V2: '嘴形', V3: '头部/视线', V4: '躯干', V5: '手部',
  A1: '韵律重音', A2: '停顿呼吸', A3: '语气词', A4: '无合成痕迹',
  E1: '场景位置', E2: '内容数据', E3: '灯光', E4: '音响', E5: '播放控制', E6: '音量控制', E7: '后台中控',
});

const arg = process.argv[2];

try {
  if (!arg) {
    const rows = listProfiles();
    console.log('\n部署档位清单（A 区契约 contracts/deployment-profile.schema.json）\n');
    console.log('实例            档位   口型引擎              并发  显存  同机  网络跳   终端');
    console.log('─'.repeat(96));
    for (const p of rows) {
      const name = p.profile_id === 'DP-C' && p.lip_sync_engine === 'viseme-fallback' ? 'DP-C-cpu' : p.profile_id;
      console.log(
        `${name.padEnd(15)} ${p.profile_id.padEnd(6)} ${p.lip_sync_engine.padEnd(21)} ` +
        `${String(p.concurrency_max).padStart(4)}  ${String(p.edge_requirements.vram_gb_min + 'G').padStart(4)}  ` +
        `${(p.edge_requirements.same_machine ? '是' : '否').padStart(3)}  ${String(p.network.network_hop_ms_budget + 'ms').padStart(6)}   ` +
        `${p.terminal_requirements.requires_local_gpu ? '需本机 GPU' : '浏览器即可'}`,
      );
    }
    const degraded = rows
      .map((p) => {
        const name = p.profile_id === 'DP-C' && p.lip_sync_engine === 'viseme-fallback' ? 'DP-C-cpu' : p.profile_id;
        const axes = p.experience_delta.filter((i) => i.expected !== 'full').map((i) => i.axis);
        return axes.length ? `${name}: ${axes.join(' ')}` : null;
      })
      .filter(Boolean);
    console.log(`\n非 full 的体验轴（必须写进报价与验收）：\n  ${degraded.join('\n  ') || '无'}\n`);
    console.log(`档位封闭集：${PROFILE_IDS.join(' / ')}（不允许第五档）\n`);
    process.exit(0);
  }

  const m = resolveDeployment(arg);
  console.log(`\n${m.profile_id} · ${m.display_name}\n实例：${m.instance_id}`);
  console.log(`并发上限 ${m.concurrency_max} 路 ｜ 网络跳预算 ${m.network_hop_ms_budget}ms`);
  console.log(`终端：os=${m.terminal.os.join('/')} ram≥${m.terminal.ram_gb_min}G browser=${m.terminal.browser} 本机GPU=${m.terminal.requires_local_gpu}`);
  console.log(`服务端：present=${m.edge.present} same_machine=${m.edge.same_machine} vram≥${m.edge.vram_gb_min}G os=${m.edge.os.join('/') || '—'}`);
  console.log('\n适配器装配（real → mock 对照，切换点位置固定）');
  console.log('─'.repeat(72));
  for (const [slot, pair] of Object.entries(m.chain)) {
    console.log(`  ${slot.padEnd(10)} ${pair.real.padEnd(34)} → ${pair.mock}`);
  }
  console.log('\n体验差异（相对 DP-A）');
  console.log('─'.repeat(72));
  const deg = m.experience_delta;
  console.log(`  等同基准档（${deg.full.length} 轴）：${deg.full.join(' ') || '—'}`);
  console.log(`  降级（${deg.degraded.length} 轴）：${deg.degraded.map((a) => `${a} ${AXIS_LABEL[a] || ''}`).join('、') || '—'}`);
  console.log(`  不提供（${deg.absent.length} 轴）：${deg.absent.join(' ') || '—'}`);
  console.log('');
} catch (err) {
  if (err instanceof DeploymentProfileError) {
    console.error(`\n[${err.code}] ${err.message}\n`);
    process.exit(2);
  }
  throw err;
}
