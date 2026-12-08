import assert from 'node:assert/strict';
import { test } from 'node:test';

import { scoreResume } from '../lib/scoring/index.ts';
import { SAMPLE_RESUME } from '../data/sample-resume.ts';
import { buildReportHtml, escapeHtml, reportFileName } from '../web/report-html.js';

test('报告包含总分、等级与五个维度', () => {
  const report = scoreResume(SAMPLE_RESUME);
  const html = buildReportHtml({ report, profile: SAMPLE_RESUME, generatedAt: '2026-12-08T10:00:00.000Z' });

  assert.ok(html.includes(`<div class="total">${report.displayTotal}</div>`));
  assert.ok(html.includes(`${report.grade.band} · ${report.grade.label}`));
  for (const dim of report.dimensions) {
    assert.ok(html.includes(dim.label), `缺少维度 ${dim.label}`);
    assert.ok(html.includes(`+${dim.weighted.toFixed(2)}`));
  }
});

test('报告是自包含的：没有外部样式表、没有图片、没有网络引用', () => {
  const report = scoreResume(SAMPLE_RESUME);
  const html = buildReportHtml({ report, profile: SAMPLE_RESUME });

  assert.ok(!/<link\b/i.test(html), '不应该引用外部样式表');
  assert.ok(!/<img\b/i.test(html), '不应该引用图片');
  assert.ok(!/https?:\/\//i.test(html), '不应该有任何网络地址');
  assert.ok(html.includes('<style>'));
});

test('简历里的尖括号会被转义，不会变成标签', () => {
  const evil = {
    education: { major: '<script>alert(1)</script>' },
  };
  const report = scoreResume(evil);
  const html = buildReportHtml({ report, profile: evil });

  assert.ok(!html.includes('<script>alert(1)</script>'), '专业名必须被转义');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('escapeHtml 覆盖五个特殊字符', () => {
  assert.equal(escapeHtml(`&<>"'`), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
});

test('有缺失维度时报告里能看到缺失原因', () => {
  const profile = { education: { school: '南京大学' } };
  const report = scoreResume(profile);
  const html = buildReportHtml({ report, profile });

  assert.ok(html.includes('缺失原因'));
  assert.ok(html.includes('缺失 · 按 60 计'));
});

test('报告文件名带日期与分数', () => {
  const report = scoreResume(SAMPLE_RESUME);
  const name = reportFileName(report, new Date(2026, 11, 8, 9, 30));
  assert.equal(name, `简历评分报告-20261208-${report.displayTotal}分.html`);
});

test('warnings 非空时出现提示框，为空时不出现', () => {
  const report = scoreResume(SAMPLE_RESUME);
  const withWarnings = buildReportHtml({
    report: { ...report, warnings: ['目标方向是按专业推断的'] },
    profile: SAMPLE_RESUME,
  });
  assert.ok(withWarnings.includes('class="warnbox"'));
  assert.ok(withWarnings.includes('目标方向是按专业推断的'));

  const withoutWarnings = buildReportHtml({ report: { ...report, warnings: [] }, profile: SAMPLE_RESUME });
  assert.ok(!withoutWarnings.includes('class="warnbox"'));
});
