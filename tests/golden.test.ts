/**
 * 黄金用例回归：输入固定、期望分固定。
 * 规则改动导致分数漂移时，这里必须显式失败，再由人工复核后更新 data/golden-cases.json。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { RULE_VERSION } from '../lib/scoring/config.ts';
import { scoreResume } from '../lib/scoring/index.ts';
import { SAMPLE_RESUME } from '../data/sample-resume.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

interface GoldenCase {
  id: string;
  name: string;
  profile: ResumeProfile;
  expected: { total: number };
}

const file = fileURLToPath(new URL('../data/golden-cases.json', import.meta.url));
const golden = JSON.parse(readFileSync(file, 'utf8')) as {
  version: string;
  cases: GoldenCase[];
};

test('黄金用例文件与规则版本一致', () => {
  assert.equal(golden.version, RULE_VERSION, '规则版本变了，黄金用例必须一起复核');
  assert.ok(golden.cases.length >= 5);
});

for (const testCase of golden.cases) {
  test(`黄金用例：${testCase.name}`, () => {
    const report = scoreResume(testCase.profile);
    assert.equal(report.total, testCase.expected.total, `${testCase.id} 分数漂移`);
    assert.equal(report.dimensions.length, 5);
    for (const dim of report.dimensions) {
      assert.ok(dim.score >= 0 && dim.score <= 100, `${dim.key} 越界`);
    }
    assert.ok(report.total >= 0 && report.total <= 100);
    assert.equal(report.displayTotal, Math.round(report.total));
  });
}

test('示例简历总分落在「良好」区间（防止数据表被误改后静默漂移）', () => {
  const report = scoreResume(SAMPLE_RESUME);
  assert.ok(report.total >= 80 && report.total <= 90, `示例简历总分 ${report.total} 超出预期区间`);
  assert.equal(report.grade.band, 'B');
});
