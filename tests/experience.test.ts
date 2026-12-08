import test from 'node:test';
import assert from 'node:assert/strict';

import { scoreExperience } from '../lib/scoring/experience.ts';
import type { ExperienceInput } from '../lib/scoring/types.ts';

test('经验缺失（undefined）→ 60 + 原因', () => {
  const result = scoreExperience(undefined);
  assert.equal(result.score, 60);
  assert.equal(result.status, 'missing');
  assert.ok(result.missingReasons.length >= 1);
});

test('确认没有经历（空数组）→ 底分 15', () => {
  const result = scoreExperience([]);
  assert.equal(result.score, 15);
  assert.equal(result.status, 'absent');
});

test('6 个月高相关实习 = 48 分（8 分/月）', () => {
  const experiences: ExperienceInput[] = [
    { company: '字节跳动', role: '后端实习生', kind: 'internship', months: 6, relevance: 'high', start: '2025-03', end: '2025-08' },
  ];
  const result = scoreExperience(experiences);
  const e1 = result.subScores.find((s) => s.key === 'e1');
  assert.equal(e1?.score, 48);
  // 0.55*48 + 0.25*0 + 0.20*55 = 26.4 + 0 + 11 = 37.4
  assert.equal(result.score, 37.4);
});

test('起止时间可以推出时长；没有时间按 3 个月估算并注明', () => {
  const fromDates = scoreExperience([
    { company: 'A', role: '开发实习', start: '2025-01', end: '2025-06', relevance: 'high' },
  ]);
  assert.equal(fromDates.subScores.find((s) => s.key === 'e1')?.score, 48);

  const guessed = scoreExperience([{ company: 'B', role: '开发实习', relevance: 'high' }]);
  assert.equal(guessed.subScores.find((s) => s.key === 'e1')?.score, 24);
  assert.ok(guessed.evidence.some((e) => e.includes('3 个月')));
});

test('时长按 12 个月封顶、总分按 100 封顶', () => {
  const result = scoreExperience([
    { company: 'A', role: '实习', months: 24, relevance: 'high' },
    { company: 'B', role: '实习', months: 24, relevance: 'high' },
  ]);
  assert.equal(result.subScores.find((s) => s.key === 'e1')?.score, 100);
  assert.ok(result.deductions.some((d) => d.includes('100')));
});

test('校园经历单项上限 40，负责人加分', () => {
  const result = scoreExperience([
    { role: '学生会主席', kind: 'campus', months: 12 },
    { role: '社团普通成员', kind: 'campus', months: 2 },
  ]);
  const items = result.evidence.filter((e) => e.startsWith('校园经历'));
  assert.ok(items[0]?.includes('40 分'));
  // 15 + 2*4 = 23
  assert.ok(items[1]?.includes('23 分'));
});

test('相关性系数：高 1.0 / 中 0.7 / 低 0.4', () => {
  const base = (relevance: 'high' | 'medium' | 'low') =>
    scoreExperience([{ company: 'A', role: 'x', months: 12, relevance }]).subScores.find((s) => s.key === 'e1')?.score;
  assert.equal(base('high'), 96);
  assert.equal(base('medium'), 67.2);
  assert.equal(base('low'), 38.4);
});

test('成长轨迹：量化成果 / 多段经历 / 负责角色 / 时间可核各 +15', () => {
  const full = scoreExperience([
    { company: 'A', role: '负责人', months: 3, start: '2025-01', end: '2025-03', bullets: ['QPS 提升 30%'] },
    { company: 'B', role: '成员', months: 2, start: '2025-04', end: '2025-05', bullets: ['完成 3 个模块'] },
  ]);
  assert.equal(full.subScores.find((s) => s.key === 'e3')?.score, 100);

  const minimal = scoreExperience([{ company: 'C', role: '成员', months: 1, bullets: ['写代码'] }]);
  assert.equal(minimal.subScores.find((s) => s.key === 'e3')?.score, 40);
});

test('没有校园经历时记录原因但不影响实习分', () => {
  const result = scoreExperience([{ company: 'A', role: '实习', months: 6, relevance: 'high' }]);
  assert.equal(result.subScores.find((s) => s.key === 'e2')?.score, 0);
  assert.ok(result.missingReasons.some((r) => r.includes('校园实践')));
});
