#!/usr/bin/env node
/**
 * 整场走查评分 CLI（判据：`19` V1.0 §3 / §5 / §6 / §8 / §10.1）。
 *
 * 两种用法：
 *   node scripts/score-venue.mjs --template                 # 出空白整场走查表（五阶段 + F/L/E 逐条）
 *   node scripts/score-venue.mjs docs/evaluation/g7-s01.json # 出场级 Gate 报告
 *
 * 退出码：0 = pass｜1 = fail｜2 = review_required｜3 = 输入非法
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  ALL_REQUIREMENTS, VENUE_THRESHOLDS, NaturalnessError,
  scoreVenue, renderVenueMarkdown, templateVenue,
} from '../src/evaluation/venue-rubric.js';

const HELP = `整场走查评分（19 号 V1.0）

用法：
  node scripts/score-venue.mjs --template [--raters r1,r2,r3] [--session id] [--profile DP-C] [--out file]
  node scripts/score-venue.mjs <walkthrough.json> [--json] [--out file]

模板说明：五阶段一次性给全（S1–S5 各 1 个观测位，多次观测改 occurrences）；
requirements 覆盖 ${ALL_REQUIREMENTS.join(' ')} 共 ${ALL_REQUIREMENTS.length} 条，每条必须显式填 pass / fail / na ——
**留空 = 未逐条判定 = fail**（19 §10.1「逐条对/错，禁止只给总分」）。
E1–E7 填 na 时，须在 experience_delta_declared 里对应置 true（否则按静默豁免判 fail）。

退出码：0 pass｜1 fail｜2 review_required｜3 输入非法
`;

const exitCodeOf = (verdict) => (verdict === 'pass' ? 0 : verdict === 'fail' ? 1 : 2);

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'boolean', default: false },
      raters: { type: 'string' },
      session: { type: 'string' },
      profile: { type: 'string' },
      json: { type: 'boolean', default: false },
      out: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }

  if (values.template) {
    const template = templateVenue({
      raters: values.raters ? values.raters.split(',').map((s) => s.trim()).filter(Boolean) : undefined,
      sessionId: values.session,
      profile: values.profile,
    });
    const text = `${JSON.stringify(template, null, 2)}\n`;
    if (values.out) {
      fs.writeFileSync(path.resolve(values.out), text, 'utf8');
      process.stdout.write(`已写入整场走查表模板：${path.resolve(values.out)}\n`);
    } else {
      process.stdout.write(text);
    }
    return 0;
  }

  const inputPath = positionals[0];
  if (!inputPath) {
    process.stderr.write('缺走查记录文件。用 --template 生成一份，或 --help 查看用法。\n');
    return 3;
  }
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    process.stderr.write(`找不到文件：${resolved}\n`);
    return 3;
  }

  const input = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const report = scoreVenue(input);
  const text = values.json ? `${JSON.stringify(report, null, 2)}\n` : renderVenueMarkdown(report);

  if (values.out) {
    fs.writeFileSync(path.resolve(values.out), text, 'utf8');
    process.stdout.write(`已写入报告：${path.resolve(values.out)}｜结论 ${report.verdict}\n`);
  } else {
    process.stdout.write(text);
  }
  return exitCodeOf(report.verdict);
}

try {
  process.exitCode = main();
} catch (err) {
  if (err instanceof NaturalnessError) {
    process.stderr.write(`[${err.code}] ${err.message}\n`);
    process.exitCode = 3;
  } else {
    throw err;
  }
}
