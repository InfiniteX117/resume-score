import test from 'node:test';
import assert from 'node:assert/strict';

import { gpaScore, rankScore, scoreMajor } from '../lib/scoring/major.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

test('GPA 分档（4.0 制）', () => {
  assert.equal(gpaScore(3.9), 100);
  assert.equal(gpaScore(3.8), 100);
  assert.equal(gpaScore(3.5), 90);
  assert.equal(gpaScore(3.2), 80);
  assert.equal(gpaScore(3.0), 72);
  assert.equal(gpaScore(2.7), 62);
  assert.equal(gpaScore(2.0), 50);
});

test('排名分档', () => {
  assert.equal(rankScore(5), 100);
  assert.equal(rankScore(10), 92);
  assert.equal(rankScore(20), 85);
  assert.equal(rankScore(30), 75);
  assert.equal(rankScore(50), 60);
});

test('GPA 与排名取较高者', () => {
  const profile: ResumeProfile = { education: { school: '南京大学', major: '软件工程', gpa: 3.0, gpaScale: 4, rankPct: 5 }, targetRole: 'back_end' };
  const m2 = scoreMajor(profile).subScores.find((s) => s.key === 'm2');
  assert.equal(m2?.score, 100);
});

test('百分制 GPA 自动折算 4.0 制', () => {
  const profile: ResumeProfile = { education: { major: '软件工程', gpa: 85, gpaScale: 100 }, targetRole: 'back_end' };
  // 85/100*4 = 3.4 → 80 分
  assert.equal(scoreMajor(profile).subScores.find((s) => s.key === 'm2')?.score, 80);
});

test('专业对口 + GPA 3.8 + 无需补强 → 94', () => {
  const profile: ResumeProfile = {
    education: { school: '南京大学', major: '软件工程', gpa: 3.8, gpaScale: 4 },
    targetRole: 'back_end',
  };
  const result = scoreMajor(profile);
  // 0.55*100 + 0.30*100 + 0.15*60 = 55 + 30 + 9 = 94
  assert.equal(result.score, 94);
});

test('数学专业投金融 → 高度对口', () => {
  const result = scoreMajor({ education: { major: '数学与应用数学', gpa: 3.5, gpaScale: 4 }, targetRole: 'finance' });
  assert.equal(result.subScores.find((s) => s.key === 'm1')?.score, 100);
});

test('汉语言文学投后端 → 基本不对口 35，靠辅修补强', () => {
  const base: ResumeProfile = {
    education: { major: '汉语言文学', gpa: 3.5, gpaScale: 4 },
    targetRole: 'back_end',
  };
  const noSupport = scoreMajor(base);
  assert.equal(noSupport.subScores.find((s) => s.key === 'm1')?.score, 35);
  assert.equal(noSupport.subScores.find((s) => s.key === 'm3')?.score, 0);
  // 0.55*35 + 0.30*90 + 0.15*0 = 19.25 + 27 = 46.25 → 46.3
  assert.equal(noSupport.score, 46.3);

  const withMinor = scoreMajor({
    ...base,
    education: { ...base.education, minor: ['计算机科学（辅修）'], relatedCourses: ['数据结构'] },
  });
  assert.equal(withMinor.subScores.find((s) => s.key === 'm3')?.score, 50);
});

test('专业缺失 → 三项都按中性 60，总分 60', () => {
  const result = scoreMajor({ education: {} });
  assert.equal(result.score, 60);
  assert.ok(result.missingReasons.length >= 2);
});

test('没指定方向但专业可识别 → 按专业推断方向', () => {
  const result = scoreMajor({ education: { major: '软件工程', gpa: 3.5, gpaScale: 4 } });
  assert.equal(result.subScores.find((s) => s.key === 'm1')?.score, 100);
});
