/**
 * 命令行入口：`npm run score -- path/to/resume.json`（或 `npm run demo`）。
 *
 * P0 阶段没有 UI，这个 CLI 就是评分内核的「可运行说明书」：
 * 输入一份 JSON 简历，输出总分 + 五维拆解 + 证据 + 建议。
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { scoreResume } from '../lib/scoring/index.ts';
import type { ResumeProfile, ScoreReport } from '../lib/scoring/types.ts';
import { SAMPLE_RESUME } from '../data/sample-resume.ts';

function bar(score: number, width = 20): string {
  const filled = Math.round((Math.max(0, Math.min(100, score)) / 100) * width);
  return `${'█'.repeat(filled)}${'░'.repeat(width - filled)}`;
}

function formatReport(report: ScoreReport): string {
  const lines: string[] = [];
  lines.push('');
  lines.push(`  简历评分报告  ·  规则版本 ${report.meta.ruleVersion}`);
  lines.push('  ' + '─'.repeat(64));
  lines.push(`  总分 ${String(report.displayTotal).padStart(3)} / 100   ${bar(report.total)}  等级 ${report.grade.band}（${report.grade.label}）`);
  lines.push(`  目标方向：${report.meta.targetRole ?? '未指定'}${report.meta.roleInferred ? '（按专业推断）' : '（用户指定）'}`);
  lines.push('');

  lines.push('  维度明细                                 得分     权重     加权');
  for (const dim of report.dimensions) {
    const status =
      dim.status === 'missing' ? '  ← 缺失按 60 计' : dim.status === 'absent' ? '  ← 确认没有，按底分' : '';
    lines.push(
      `  ${dim.label.padEnd(4, '　')} ${bar(dim.score)} ${String(dim.score).padStart(5)}   ${String(dim.weight).padStart(3)}   ${String(dim.weighted).padStart(6)}${status}`,
    );
  }
  lines.push('');

  for (const dim of report.dimensions) {
    lines.push(`  ▸ ${dim.label}（${dim.weight}%）`);
    for (const sub of dim.subScores) {
      lines.push(`      · ${sub.label} ${sub.score} 分（子项权重 ${sub.weight}%）${sub.reason ? ` — ${sub.reason}` : ''}`);
    }
    for (const ev of dim.evidence) lines.push(`      ✓ ${ev}`);
    for (const dd of dim.deductions) lines.push(`      ! ${dd}`);
    for (const mr of dim.missingReasons) lines.push(`      ? ${mr}`);
    lines.push('');
  }

  if (report.suggestions.length > 0) {
    lines.push('  优先提分建议（潜在收益为上限估算，不是承诺值）');
    for (const s of report.suggestions) {
      lines.push(`  ${s.dimension} +${s.potentialGain}：${s.title}`);
      lines.push(`      ${s.detail}`);
    }
    lines.push('');
  }

  if (report.warnings.length > 0) {
    lines.push('  提示');
    for (const w of report.warnings) lines.push(`  · ${w}`);
    lines.push('');
  }

  return lines.join('\n');
}

function assertProfile(value: unknown, source: string): ResumeProfile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${source} 的内容必须是 JSON 对象`);
  }
  const profile = value as ResumeProfile;
  if (profile.education === undefined || typeof profile.education !== 'object' || profile.education === null) {
    throw new Error(`${source} 缺少 education 字段（至少给 school / major / gpa 之一）`);
  }
  return profile;
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      demo: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });

  let profile: ResumeProfile;
  let source = '内置示例';

  if (values.demo || positionals.length === 0) {
    profile = SAMPLE_RESUME;
  } else {
    const file = resolve(positionals[0]);
    source = file;
    const raw = await readFile(file, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new Error(`${file} 不是合法 JSON：${(error as Error).message}`);
    }
    profile = assertProfile(parsed, file);
  }

  const report = scoreResume(profile);

  if (values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }

  process.stdout.write(`${formatReport(report)}\n  （输入来源：${source}）\n\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`评分失败：${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
