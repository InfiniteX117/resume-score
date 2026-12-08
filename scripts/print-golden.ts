/**
 * 维护工具：打印黄金用例的当前得分，用于人工复核期望值是否漂移。
 * 用法：node scripts/print-golden.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { scoreResume } from '../lib/scoring/index.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

interface GoldenCase {
  id: string;
  name: string;
  profile: ResumeProfile;
  expected: { total: number };
}

const file = fileURLToPath(new URL('../data/golden-cases.json', import.meta.url));
const data = JSON.parse(readFileSync(file, 'utf8')) as { version: string; cases: GoldenCase[] };

console.log(`黄金用例版本 ${data.version}`);
for (const testCase of data.cases) {
  const report = scoreResume(testCase.profile);
  const dims = report.dimensions.map((d) => `${d.label} ${d.score}`).join(' | ');
  const delta = report.total - testCase.expected.total;
  const flag = delta === 0 ? 'OK' : `偏差 ${delta > 0 ? '+' : ''}${delta.toFixed(1)}`;
  console.log(`\n[${flag}] ${testCase.id} — ${testCase.name}`);
  console.log(`  当前 ${report.total}（展示 ${report.displayTotal}，${report.grade.band}）/ 期望 ${testCase.expected.total}`);
  console.log(`  ${dims}`);
}
