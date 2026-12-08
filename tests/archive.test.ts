import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scoreResume } from '../lib/scoring/index.ts';
import { SAMPLE_RESUME } from '../data/sample-resume.ts';
import {
  ARCHIVE_SCHEMA,
  archiveFileName,
  diffReports,
  parseArchive,
  toArchive,
} from '../web/archive.js';

function makeArchive(when = new Date('2026-12-08T10:00:00.000Z')) {
  const report = scoreResume(SAMPLE_RESUME);
  return { report, archive: toArchive({ profile: SAMPLE_RESUME, report, when }) };
}

test('存档往返：toArchive → JSON → parseArchive 后简历内容一致', () => {
  const { archive } = makeArchive();
  const parsed = parseArchive(JSON.stringify(archive));

  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.archive.schema, ARCHIVE_SCHEMA);
  assert.equal(parsed.archive.savedAt, '2026-12-08T10:00:00.000Z');
  assert.deepEqual(parsed.archive.profile, SAMPLE_RESUME);
  assert.equal(parsed.warnings.length, 0);
});

test('存档里带着分数快照，能直接对比', () => {
  const { report, archive } = makeArchive();
  const parsed = parseArchive(JSON.stringify(archive));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  assert.equal(parsed.archive.scores.total, report.total);
  assert.equal(parsed.archive.scores.dimensions.length, 5);
});

test('损坏的 JSON 给出可读错误而不是抛异常', () => {
  const parsed = parseArchive('{ 这不是 json');
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.error, /JSON/);
});

test('不是本工具的 JSON 会被拒绝', () => {
  const parsed = parseArchive(JSON.stringify({ hello: 'world' }));
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.error, /resume-score-archive/);
});

test('缺少 education 的存档会被拒绝', () => {
  const parsed = parseArchive(JSON.stringify({ schema: ARCHIVE_SCHEMA, profile: { experiences: [] } }));
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.error, /学历/);
});

test('字段类型不对的存档会被拒绝', () => {
  const parsed = parseArchive(
    JSON.stringify({ schema: ARCHIVE_SCHEMA, profile: { education: {}, experiences: '不是数组' } }),
  );
  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.match(parsed.error, /experiences/);
});

test('未知字段会被丢弃，不会污染评分器', () => {
  const parsed = parseArchive(
    JSON.stringify({
      schema: ARCHIVE_SCHEMA,
      profile: { education: { school: '南京大学' }, hacked: true, scores: 'oops' },
    }),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.deepEqual(Object.keys(parsed.archive.profile), ['education']);
});

test('版本不一致时仍尽力读取，但给出提示', () => {
  const parsed = parseArchive(
    JSON.stringify({ schema: 'resume-score-archive/0', profile: { education: {} } }),
  );
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.match(parsed.warnings.join(' '), /版本/);
});

test('没有分数快照时提示「只能恢复表单」', () => {
  const parsed = parseArchive(JSON.stringify({ schema: ARCHIVE_SCHEMA, profile: { education: {} } }));
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.archive.scores, null);
  assert.match(parsed.warnings.join(' '), /重新计算|没有分数快照/);
});

test('diffReports 算总分与各维度的差值', () => {
  const base = {
    total: 70,
    dimensions: [
      { key: 'education', label: '学历', score: 60 },
      { key: 'experience', label: '经验', score: 80 },
    ],
  };
  const current = {
    total: 82.5,
    dimensions: [
      { key: 'education', label: '学历', score: 85 },
      { key: 'experience', label: '经验', score: 80 },
      { key: 'skills', label: '技能', score: 90 },
    ],
  };

  const diff = diffReports(base, current);
  assert.equal(diff.total.from, 70);
  assert.equal(diff.total.to, 82.5);
  assert.equal(diff.total.delta, 12.5);

  const edu = diff.dimensions.find((row) => row.key === 'education');
  assert.deepEqual(edu, { key: 'education', label: '学历', from: 60, to: 85, delta: 25 });

  const exp = diff.dimensions.find((row) => row.key === 'experience');
  assert.equal(exp?.delta, 0);

  const skill = diff.dimensions.find((row) => row.key === 'skills');
  assert.equal(skill?.from, null, '存档里没有的维度显示为 null');
  assert.equal(skill?.delta, null);
});

test('diffReports 对空输入不崩', () => {
  const diff = diffReports(null, { total: 60, dimensions: [] });
  assert.equal(diff.total.from, null);
  assert.equal(diff.total.delta, null);
  assert.deepEqual(diff.dimensions, []);
});

test('存档文件名带时间与分数', () => {
  const { report, archive } = makeArchive(new Date(2026, 11, 8, 18, 30));
  const name = archiveFileName({ ...archive, scores: { displayTotal: report.displayTotal } });
  assert.equal(name, `简历存档-20261208-1830-${report.displayTotal}分.json`);
});
