import test from 'node:test';
import assert from 'node:assert/strict';

import { scoreSkills } from '../lib/scoring/skills.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

const base: ResumeProfile = { education: { school: '南京大学', major: '软件工程' } };

test('技能缺失 → 60 + 原因', () => {
  const result = scoreSkills({ ...base, targetRole: 'back_end' });
  assert.equal(result.score, 60);
  assert.equal(result.status, 'missing');
});

test('确认没有技能 → 底分 20', () => {
  const result = scoreSkills({ ...base, targetRole: 'back_end', skills: [] });
  assert.equal(result.score, 20);
  assert.equal(result.status, 'absent');
});

test('岗位覆盖度按必备 2 / 加分 1 加权', () => {
  // 后端必备 java/spring/mysql/redis/linux/git 共 12 分权重；全量权重 19；少一个 git → 10/19
  const partial = scoreSkills({
    ...base,
    targetRole: 'back_end',
    skills: ['java', 'spring', 'mysql', 'redis', 'linux'].map((name) => ({ name, evidence: 'used' as const })),
  });
  const k1 = partial.subScores.find((s) => s.key === 'k1');
  assert.equal(k1?.score, Number(((10 / 19) * 100).toFixed(1)));
  assert.ok(partial.missingReasons.some((r) => r.startsWith('缺少必备技能')));

  // 必备项齐全 → 12/19 = 63.2，且不再提示缺必备技能
  const full = scoreSkills({
    ...base,
    targetRole: 'back_end',
    skills: ['java', 'spring', 'mysql', 'redis', 'linux', 'git'].map((name) => ({ name, evidence: 'used' as const })),
  });
  assert.equal(full.subScores.find((s) => s.key === 'k1')?.score, 63.2);
  assert.ok(!full.missingReasons.some((r) => r.startsWith('缺少必备技能')));
});

test('证据强度：有使用场景 100 / 仅罗列 40 / 有证书 85 / 未标注 50', () => {
  const result = scoreSkills({
    ...base,
    targetRole: 'back_end',
    skills: [
      { name: 'Java', evidence: 'used' },
      { name: 'MySQL', evidence: 'certified' },
      { name: 'Redis', evidence: 'listed' },
      { name: 'Kafka' },
    ],
  });
  const k2 = result.subScores.find((s) => s.key === 'k2');
  // (100 + 85 + 40 + 50) / 4 = 68.75 → 保留 1 位小数 68.8
  assert.equal(k2?.score, 68.8);
});

test('反堆砌：≥12 项且 ≥60% 只有罗列 → 证据强度 ×0.7 并提示', () => {
  const skills = Array.from({ length: 12 }, (_, i) => ({ name: `技能${i}`, evidence: 'listed' as const }));
  const result = scoreSkills({ ...base, targetRole: 'back_end', skills });
  assert.equal(result.subScores.find((s) => s.key === 'k2')?.score, 28);
  assert.ok(result.deductions.some((d) => d.includes('堆砌')));
});

test('证书取最高分，其余每项 +5，封顶 100', () => {
  const result = scoreSkills({
    ...base,
    targetRole: 'back_end',
    skills: [{ name: 'Java', evidence: 'used' }],
    certificates: [{ name: 'CET-6' }, { name: '计算机二级' }, { name: '普通话' }],
  });
  assert.equal(result.subScores.find((s) => s.key === 'k3')?.score, 100);
});

test('没有指定方向且专业无法识别时覆盖度按中性 60', () => {
  const result = scoreSkills({
    education: {},
    skills: [{ name: 'Java', evidence: 'used' }],
  });
  assert.equal(result.subScores.find((s) => s.key === 'k1')?.score, 60);
  assert.ok(result.missingReasons.some((r) => r.includes('目标方向')));
});

test('技能维度总分 = 0.45·K1 + 0.35·K2 + 0.20·K3', () => {
  const result = scoreSkills({
    ...base,
    targetRole: 'front_end',
    skills: [
      { name: 'JavaScript', evidence: 'used' },
      { name: 'TypeScript', evidence: 'listed' },
      { name: 'HTML', evidence: 'used' },
      { name: 'CSS', evidence: 'used' },
      { name: 'Git', evidence: 'listed' },
    ],
    certificates: [{ name: 'CET-4' }],
  });
  const [k1, k2, k3] = ['k1', 'k2', 'k3'].map((k) => result.subScores.find((s) => s.key === k)?.score ?? 0);
  assert.equal(result.score, Number((0.45 * k1 + 0.35 * k2 + 0.2 * k3).toFixed(1)));
});
