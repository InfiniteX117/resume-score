import test from 'node:test';
import assert from 'node:assert/strict';

import { lookupSchool, scoreEducation } from '../lib/scoring/education.ts';
import { SCHOOLS } from '../data/schools.ts';

test('院校层级：C9 / 985 / 211 / 双一流 / 一本 / 民办', () => {
  assert.equal(lookupSchool('南京大学').tier, 'c9');
  assert.equal(lookupSchool('北大').tier, 'c9');
  assert.equal(lookupSchool('北京航空航天大学').tier, 'project985');
  assert.equal(lookupSchool('北京邮电大学').tier, 'project211');
  assert.equal(lookupSchool('上海科技大学').tier, 'doubleFirstClass');
  assert.equal(lookupSchool('深圳大学').tier, 'ben1');
  assert.equal(lookupSchool('武昌首义学院').tier, 'minban');
});

test('带括号的校名按归一化后精确匹配', () => {
  assert.equal(lookupSchool('中国矿业大学（北京）').tier, 'project211');
});

test('院校库覆盖全国普通高校（官方档齐全，近似档标注 approximate）', () => {
  // 官方名单：C9 9 所 + 985 39 所 + 211 116 所 + 双一流 148 所
  assert.equal(SCHOOLS.filter((school) => school.tier === 'c9').length, 9);
  assert.equal(
    SCHOOLS.filter((school) => school.tier === 'c9' || school.tier === 'project985').length,
    39,
  );
  assert.equal(
    SCHOOLS.filter((school) =>
      ['c9', 'project985', 'project211', 'doubleFirstClass'].includes(school.tier),
    ).length,
    148,
  );
  // 一本 / 二本是推算档，必须带 approximate 标记，页面据此提示「可手动纠正」
  const ben1 = lookupSchool('安徽工业大学');
  assert.equal(ben1.tier, 'ben1');
  assert.equal(ben1.approximate, true);
  const ben2 = lookupSchool('皖西学院');
  assert.equal(ben2.tier, 'ben2');
  assert.equal(ben2.approximate, true);
  // 官方档不带 approximate
  assert.equal(lookupSchool('南京大学').approximate, false);
  // 专科院校大量收录
  assert.ok(SCHOOLS.filter((school) => school.tier === 'vocational').length > 1000);
});

test('分校区按主体校定级', () => {
  const match = lookupSchool('哈尔滨工业大学（威海）');
  assert.equal(match.tier, 'c9');
  assert.equal(match.matched, '哈尔滨工业大学');
});

test('独立学院不继承母体校的官方档次', () => {
  const match = lookupSchool('南京大学金陵学院');
  // 独立学院按民办计（规范里民办 = 53），关键是绝不能借用南京大学的 C9
  assert.equal(match.tier, 'minban');
  assert.notEqual(match.tier, 'c9');
});

test('未收录院校返回缺失而不是乱猜', () => {
  const match = lookupSchool('某某市立职业技术学院');
  assert.equal(match.tier, null);
  assert.ok((match.reason ?? '').length > 0);
});

test('学历分严格等于层级分（不做任何修饰）', () => {
  assert.equal(scoreEducation({ school: '南京大学' }).score, 100);
  assert.equal(scoreEducation({ school: '北京航空航天大学' }).score, 92);
  assert.equal(scoreEducation({ school: '北京邮电大学' }).score, 85);
  assert.equal(scoreEducation({ school: '上海科技大学' }).score, 77);
  assert.equal(scoreEducation({ school: '深圳大学' }).score, 71);
  assert.equal(scoreEducation({ school: '武昌首义学院' }).score, 53);
});

test('GPA / 学位层次不影响学历分（避免双重计分）', () => {
  const a = scoreEducation({ school: '南京大学', gpa: 4.0 });
  const b = scoreEducation({ school: '南京大学', gpa: 2.0, degree: '硕士' });
  assert.equal(a.score, b.score);
});

test('学校缺失 → 60 分且记录原因', () => {
  const result = scoreEducation({});
  assert.equal(result.score, 60);
  assert.equal(result.status, 'missing');
  assert.ok(result.missingReasons.length >= 1);
});

test('手动指定层级优先于院校库', () => {
  const result = scoreEducation({ school: '某未收录大学', schoolTier: 'ben1' });
  assert.equal(result.score, 71);
  assert.equal(result.status, 'scored');
});

test('海外院校按 QS 分档', () => {
  assert.equal(scoreEducation({ schoolTier: 'overseas', qsRank: 50 }).score, 92);
  assert.equal(scoreEducation({ schoolTier: 'overseas', qsRank: 250 }).score, 85);
  assert.equal(scoreEducation({ schoolTier: 'overseas', qsRank: 450 }).score, 77);
  assert.equal(scoreEducation({ schoolTier: 'overseas', qsRank: 900 }).score, 71);
  const noRank = scoreEducation({ schoolTier: 'overseas' });
  assert.equal(noRank.score, 60);
  assert.ok(noRank.missingReasons.some((r) => r.includes('QS')));
});

test('专科按民办档 53 计并记录规范未覆盖', () => {
  const result = scoreEducation({ schoolTier: 'vocational' });
  assert.equal(result.score, 53);
  assert.ok(result.missingReasons.some((r) => r.includes('专科')));
});

test('院校未收录但学历层次是专科 → 53，不是缺失 60', () => {
  const result = scoreEducation({ school: '某某职业技术学院', degree: '专科' });
  assert.equal(result.score, 53);
  assert.equal(result.status, 'scored');
});

test('院校未收录且本科 → 缺失 60', () => {
  const result = scoreEducation({ school: '某某职业技术学院', degree: '本科' });
  assert.equal(result.score, 60);
  assert.equal(result.status, 'missing');
});
