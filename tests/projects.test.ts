import test from 'node:test';
import assert from 'node:assert/strict';

import { scoreProjects } from '../lib/scoring/projects.ts';

test('项目缺失 → 60；确认没有 → 10', () => {
  assert.equal(scoreProjects(undefined).score, 60);
  assert.equal(scoreProjects([]).score, 10);
});

test('满分项目：角色 + 量化 + 链接 + 上线 + 协作 + 获奖', () => {
  const result = scoreProjects([
    {
      name: '校园二手平台',
      role: '后端负责人',
      stack: ['Java', 'Spring Boot', 'MySQL'],
      metrics: ['用户 3000+'],
      links: ['https://github.com/x/y'],
      awards: ['校赛二等奖'],
      teamSize: 4,
      isOnline: true,
    },
  ]);
  assert.equal(result.score, 100);
});

test('只有名字的项目按最低档计分', () => {
  const result = scoreProjects([{ name: '课程作业' }]);
  // P1 = 40, P2 = 0, P3 = 0 → 0.35*40 = 14
  assert.equal(result.score, 14);
});

test('多项目按 0.7×最高 + 0.3×平均 聚合，防止堆小作业', () => {
  const good = {
    name: 'A',
    role: '负责人',
    stack: ['a', 'b', 'c'],
    metrics: ['1'],
    links: ['https://github.com/a'],
    teamSize: 2,
    isOnline: true,
  };
  const weak = { name: 'B' };

  const one = scoreProjects([good]);
  // P1=85, P2=100, P3=80 → 89.8
  assert.equal(one.score, 89.8);

  const both = scoreProjects([good, weak]);
  // P1 = 0.7*85 + 0.3*62.5 = 78.25；P2 = 0.7*100 + 0.3*50 = 85；P3 = 0.7*80 + 0.3*40 = 68
  // 0.35*78.25 + 0.40*85 + 0.25*68 = 27.3875 + 34 + 17 = 78.3875 → 78.4
  assert.equal(both.score, 78.4);
  assert.ok(both.score < one.score);
});

test('缺少角色/量化/链接时给出缺失原因', () => {
  const dim = scoreProjects([{ name: 'X', links: ['https://github.com/x'] }]);
  assert.ok(dim.missingReasons.some((r) => r.includes('角色') || r.includes('量化')));
});

test('项目超过 3 个时提示堆数量不能提分', () => {
  const dim = scoreProjects([{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }]);
  assert.ok(dim.deductions.some((d) => d.includes('堆数量')));
});
