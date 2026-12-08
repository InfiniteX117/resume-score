import test from 'node:test';
import assert from 'node:assert/strict';

import { gradeOf, scoreResume, verifyWeights } from '../lib/scoring/index.ts';
import { SAMPLE_RESUME } from '../data/sample-resume.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

test('五个维度权重之和必须是 100', () => {
  const check = verifyWeights();
  assert.equal(check.ok, true);
  assert.equal(check.sum, 100);
});

test('总分 = 各维度加权和，且始终在 0-100', () => {
  const report = scoreResume(SAMPLE_RESUME);
  const sum = report.dimensions.reduce((s, d) => s + d.weighted, 0);
  assert.ok(Math.abs(report.total - sum) < 0.05, `total=${report.total} sum=${sum}`);
  assert.ok(report.total >= 0 && report.total <= 100);
  assert.equal(report.dimensions.length, 5);
  assert.equal(report.displayTotal, Math.round(report.total));
});

test('评分是纯函数：同样输入两次结果完全一致', () => {
  const a = scoreResume(SAMPLE_RESUME, { now: new Date('2026-01-01T00:00:00Z') });
  const b = scoreResume(SAMPLE_RESUME, { now: new Date('2026-01-01T00:00:00Z') });
  assert.deepEqual(a, b);
});

test('全空简历 → 五个维度都是中性 60，总分 60', () => {
  const report = scoreResume({ education: {} });
  assert.equal(report.total, 60);
  for (const dim of report.dimensions) assert.equal(dim.score, 60);
});

test('维度状态区分 missing / absent', () => {
  const report = scoreResume({ education: {}, experiences: [], projects: [], skills: [] });
  const exp = report.dimensions.find((d) => d.key === 'experience');
  assert.equal(exp?.status, 'absent');
  assert.equal(exp?.score, 15);
  const edu = report.dimensions.find((d) => d.key === 'education');
  assert.equal(edu?.status, 'missing');
});

test('等级带边界', () => {
  assert.equal(gradeOf(90).band, 'A');
  assert.equal(gradeOf(89.9).band, 'B');
  assert.equal(gradeOf(80).band, 'B');
  assert.equal(gradeOf(70).band, 'C');
  assert.equal(gradeOf(60).band, 'D');
  assert.equal(gradeOf(59.9).band, 'E');
});

test('建议按潜在收益排序，最多 3 条', () => {
  const report = scoreResume({ education: { school: '深圳大学', major: '软件工程' } });
  assert.ok(report.suggestions.length <= 3);
  const gains = report.suggestions.map((s) => s.potentialGain);
  assert.deepEqual(gains, [...gains].sort((a, b) => b - a));
});

test('未指定方向时报告标注「推断」并给出提示', () => {
  const profile: ResumeProfile = { education: { school: '南京大学', major: '软件工程' } };
  const report = scoreResume(profile);
  assert.equal(report.meta.roleInferred, true);
  assert.equal(report.meta.targetRole, 'back_end');
  assert.ok(report.warnings.some((w) => w.includes('推断')));
});

test('明确指定方向时不覆盖用户选择', () => {
  const report = scoreResume({ education: { school: '南京大学', major: '软件工程' }, targetRole: 'product' });
  assert.equal(report.meta.targetRole, 'product');
  assert.equal(report.meta.roleInferred, false);
});
