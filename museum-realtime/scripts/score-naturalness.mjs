#!/usr/bin/env node
/**
 * 自然度评分汇总 CLI（判据：`18` V1.2 + `25` V1.0）。
 *
 * 两种用法：
 *   node scripts/score-naturalness.mjs --template --turns 12            # 出空白评分表
 *   node scripts/score-naturalness.mjs docs/evaluation/av-g1-s01.json   # 出 Gate 报告
 *
 * 退出码（可直接进 CI / 过程门）：
 *   0 = pass｜1 = fail｜2 = review_required（复评或重新校准）｜3 = 输入非法
 *
 * 为什么要有退出码：`18` §7.2 要求「多人盲评 + 争议复评」。只要结论停在口头，
 * 「这轮先算过」就会变成常态；把它做成非零退出码，才拦得住。
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  ALL_DIMENSIONS, THRESHOLDS, NaturalnessError,
  scoreSession, renderMarkdown, templateRatings,
} from '../src/evaluation/rubric.js';

const HELP = `自然度评分汇总（18 号 V1.2 / 25 号 V1.0）

用法：
  node scripts/score-naturalness.mjs --template [--turns 12] [--raters r1,r2,r3] [--session id] [--out file]
  node scripts/score-naturalness.mjs <ratings.json> [--json] [--out file]

选项：
  --template        生成空白评分表（JSON）
  --turns <n>       模板轮次数（默认 12）
  --raters <list>   模板评分员，逗号分隔（默认 r1,r2,r3；至少 ${THRESHOLDS.minRaters} 人）
  --session <id>    模板 session_id
  --axes <list>     评分轴，默认全部（视觉五维不可裁剪）
  --json            以 JSON 输出报告（默认 Markdown）
  --out <file>      写入文件而不是 stdout
  --help            显示本帮助

退出码：0 pass｜1 fail｜2 review_required｜3 输入非法
`;

const exitCodeOf = (verdict) => (verdict === 'pass' ? 0 : verdict === 'fail' ? 1 : 2);

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      template: { type: 'boolean', default: false },
      turns: { type: 'string' },
      raters: { type: 'string' },
      session: { type: 'string' },
      axes: { type: 'string' },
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
    const raters = values.raters ? values.raters.split(',').map((s) => s.trim()).filter(Boolean) : ['r1', 'r2', 'r3'];
    if (raters.length < THRESHOLDS.minRaters) {
      throw new NaturalnessError('rater_count_insufficient', `模板评分员至少 ${THRESHOLDS.minRaters} 人`);
    }
    const axes = values.axes ? values.axes.split(',').map((s) => s.trim()).filter(Boolean) : ALL_DIMENSIONS;
    const turns = values.turns ? Number(values.turns) : 12;
    if (!Number.isInteger(turns) || turns < 1) {
      throw new NaturalnessError('ratings_invalid', '--turns 必须是正整数');
    }
    const template = templateRatings({
      sessionId: values.session ?? 'av-g1-sXX',
      turns,
      raters,
      axes,
    });
    const text = `${JSON.stringify(template, null, 2)}\n`;
    if (values.out) {
      fs.writeFileSync(path.resolve(values.out), text, 'utf8');
      process.stdout.write(`已写入评分表模板：${path.resolve(values.out)}（${turns} 轮 × ${raters.length} 人）\n`);
    } else {
      process.stdout.write(text);
    }
    return 0;
  }

  const inputPath = positionals[0];
  if (!inputPath) {
    process.stderr.write('缺评分文件。用 --template 生成一份，或 --help 查看用法。\n');
    return 3;
  }
  const resolved = path.resolve(inputPath);
  if (!fs.existsSync(resolved)) {
    process.stderr.write(`找不到文件：${resolved}\n`);
    return 3;
  }

  const input = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const report = scoreSession(input);
  const text = values.json ? `${JSON.stringify(report, null, 2)}\n` : renderMarkdown(report);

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
