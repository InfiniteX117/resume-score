/**
 * 报告导出：把一次评分结果渲染成「自包含的单文件 HTML」。
 *
 * 为什么不用 PDF 库：项目零依赖，而中文 PDF 要内嵌字体子集+正确的 CMap，
 * 自己写等于重造一个排版引擎。HTML 自包含文件在浏览器里打印就是 A4 PDF，
 * 而且用户可以直接存档、发邮件、丢进任何笔记软件——比 PDF 更好用。
 *
 * 这个模块不碰 DOM，Node 里可以直接 import 来生成报告（见 tests/report-html.test.ts）。
 */

const STATUS_TEXT = {
  scored: '',
  missing: '缺失 · 按 60 计',
  absent: '确认没有 · 底分',
};

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** 简历里的任何文字都可能带尖括号（学校名、项目描述、证据片段），必须转义。 */
export function escapeHtml(raw) {
  return String(raw ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

function stat(label, value) {
  if (value === null || value === undefined || value === '') return '';
  return `<div class="stat"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`;
}

function listBlock(title, items, className = '') {
  if (!items || items.length === 0) return '';
  const lis = items.map((item) => `<li>${escapeHtml(item)}</li>`).join('\n');
  return `<div class="block ${className}"><h4>${escapeHtml(title)}</h4><ul>${lis}</ul></div>`;
}

function subScoreTable(subScores) {
  if (!subScores || subScores.length === 0) return '';
  const rows = subScores
    .map((sub) => {
      const reason = sub.reason ? `<span class="sub-reason">${escapeHtml(sub.reason)}</span>` : '';
      return `<tr><td>${escapeHtml(sub.label)}${reason}</td><td class="num">${escapeHtml(sub.weight)}%</td><td class="num">${escapeHtml(sub.score)}</td></tr>`;
    })
    .join('\n');
  return `<table class="sub"><thead><tr><th>子项</th><th class="num">权重</th><th class="num">得分</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function dimensionSection(dim) {
  const status = STATUS_TEXT[dim.status] ?? '';
  const head = `<h3>${escapeHtml(dim.label)}<span class="dim-weight">权重 ${escapeHtml(dim.weight)}%</span><span class="dim-score">${escapeHtml(dim.score)}<small> / 100</small></span></h3>`;
  const statusLine = status
    ? `<p class="status ${escapeHtml(dim.status)}">${escapeHtml(status)} · 加权贡献 +${escapeHtml(dim.weighted.toFixed(2))}</p>`
    : `<p class="status">加权贡献 +${escapeHtml(dim.weighted.toFixed(2))}</p>`;

  return `<section class="dim">
${head}
${statusLine}
${subScoreTable(dim.subScores)}
${listBlock('判定依据', dim.evidence)}
${listBlock('扣分项', dim.deductions, 'bad')}
${listBlock('缺失原因', dim.missingReasons, 'warn')}
</section>`;
}

function profileFacts(profile) {
  const edu = profile?.education ?? {};
  const facts = [
    stat('学校', edu.school),
    stat('层级', edu.schoolTier),
    stat('学历层次', edu.degree),
    stat('专业', edu.major),
    stat('GPA', edu.gpa === undefined ? '' : edu.gpaScale ? `${edu.gpa} / ${edu.gpaScale}` : edu.gpa),
    stat('专业排名', edu.rankPct === undefined ? '' : `前 ${edu.rankPct}%`),
    stat('实习/工作', profile?.experiences === undefined ? '未填写' : profile.experiences.length === 0 ? '确认没有' : `${profile.experiences.length} 段`),
    stat('项目', profile?.projects === undefined ? '未填写' : profile.projects.length === 0 ? '确认没有' : `${profile.projects.length} 个`),
    stat('技能', profile?.skills === undefined ? '未填写' : profile.skills.length === 0 ? '确认没有' : `${profile.skills.length} 项`),
  ].filter(Boolean);
  return facts.length > 0 ? `<dl class="facts">${facts.join('')}</dl>` : '';
}

const REPORT_CSS = `
:root { color-scheme: light; }
* { box-sizing: border-box; }
body {
  margin: 0; padding: 28px 20px 48px;
  background: #f2f4f7; color: #101828;
  font: 14px/1.65 -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
}
.report { max-width: 760px; margin: 0 auto; background: #fff; border-radius: 14px; padding: 34px 38px 30px; box-shadow: 0 1px 2px rgba(16,24,40,.06), 0 12px 32px rgba(16,24,40,.06); }
header.rpt-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 12px; border-bottom: 1px solid #e4e7ec; padding-bottom: 14px; }
header.rpt-head h1 { margin: 0; font-size: 20px; letter-spacing: .01em; }
.rpt-meta { color: #667085; font-size: 12.5px; }
.hero { display: flex; align-items: center; gap: 20px; margin: 24px 0 8px; }
.hero .total { font-size: 64px; font-weight: 700; line-height: 1; letter-spacing: -.02em; }
.hero .grade { display: inline-block; padding: 4px 12px; border-radius: 999px; font-weight: 600; background: #eef2ff; color: #3538cd; }
.hero .grade[data-band="A"], .hero .grade[data-band="B"] { background: #ecfdf3; color: #027a48; }
.hero .grade[data-band="C"] { background: #fffaeb; color: #b54708; }
.hero .grade[data-band="D"], .hero .grade[data-band="E"] { background: #fef3f2; color: #b42318; }
.hero .sub { color: #667085; font-size: 13px; }
h2.sec { font-size: 15px; margin: 28px 0 10px; padding-bottom: 6px; border-bottom: 1px solid #e4e7ec; }
.facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 6px 18px; margin: 10px 0 0; }
.stat { display: flex; gap: 8px; font-size: 13px; }
.stat dt { color: #667085; white-space: nowrap; }
.stat dd { margin: 0; font-weight: 600; }
table { width: 100%; border-collapse: collapse; margin: 12px 0 4px; font-size: 13px; }
th, td { text-align: left; padding: 7px 10px; border-bottom: 1px solid #eef1f5; vertical-align: top; }
th { color: #667085; font-weight: 600; background: #fafbfc; }
td.num, th.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.sub-reason { display: block; color: #667085; font-size: 12px; margin-top: 2px; }
.dim { margin-top: 22px; break-inside: avoid; }
.dim h3 { display: flex; align-items: baseline; gap: 10px; margin: 0 0 4px; font-size: 14.5px; }
.dim h3 .dim-weight { color: #667085; font-size: 12px; font-weight: 400; }
.dim h3 .dim-score { margin-left: auto; font-size: 22px; font-variant-numeric: tabular-nums; }
.dim h3 .dim-score small { color: #98a2b3; font-size: 12px; font-weight: 400; }
.status { margin: 0 0 2px; color: #667085; font-size: 12.5px; }
.status.missing { color: #b54708; }
.status.absent { color: #667085; }
.block { margin-top: 10px; }
.block h4 { margin: 0 0 4px; font-size: 12.5px; color: #475467; }
.block ul { margin: 0; padding-left: 18px; }
.block li { margin: 2px 0; font-size: 13px; }
.block.bad h4 { color: #b42318; }
.block.warn h4 { color: #b54708; }
.warnbox { margin-top: 16px; padding: 10px 14px; border-radius: 10px; background: #fffaeb; color: #7a2e0e; font-size: 12.5px; }
.warnbox ul { margin: 4px 0 0; padding-left: 18px; }
footer.rpt-foot { margin-top: 26px; padding-top: 12px; border-top: 1px solid #e4e7ec; color: #98a2b3; font-size: 12px; }
.toolbar { max-width: 760px; margin: 0 auto 12px; display: flex; gap: 10px; justify-content: flex-end; }
.toolbar button { font: inherit; padding: 8px 16px; border-radius: 10px; border: 1px solid #d0d5dd; background: #fff; cursor: pointer; }
.toolbar button:hover { border-color: #98a2b3; }
@media print {
  body { background: #fff; padding: 0; font-size: 12.5px; }
  .report { box-shadow: none; border-radius: 0; padding: 0; max-width: none; }
  .toolbar, .no-print { display: none !important; }
  .dim { break-inside: avoid; }
  a { color: inherit; text-decoration: none; }
}
@page { size: A4; margin: 14mm 15mm; }
`;

/**
 * 生成完整报告 HTML。
 * @param {{ report: import('../lib/scoring/types.js').ScoreReport, profile?: object, generatedAt?: string }} input
 * @returns {string}
 */
export function buildReportHtml({ report, profile = {}, generatedAt }) {
  const roleName = report.meta?.targetRole
    ? report.meta.roleInferred
      ? `${report.meta.targetRole}（按专业推断）`
      : `${report.meta.targetRole}（用户指定）`
    : '未确定';

  const when = generatedAt ?? report.meta?.scoredAt ?? new Date().toISOString();
  const whenText = formatTime(when);

  const dimRows = report.dimensions
    .map(
      (dim) =>
        `<tr><td>${escapeHtml(dim.label)}</td><td class="num">${escapeHtml(dim.weight)}%</td><td class="num">${escapeHtml(dim.score)}</td><td class="num">+${escapeHtml(dim.weighted.toFixed(2))}</td></tr>`,
    )
    .join('\n');

  const warnings =
    report.warnings?.length > 0
      ? `<div class="warnbox"><strong>提示</strong><ul>${report.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`
      : '';

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>简历评分报告 · ${escapeHtml(report.displayTotal)} 分（${escapeHtml(report.grade.band)}）</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<div class="toolbar no-print"><button type="button" onclick="window.print()">打印 / 另存为 PDF</button></div>
<main class="report">
  <header class="rpt-head">
    <h1>简历评分报告</h1>
    <span class="rpt-meta">规则版本 ${escapeHtml(report.meta?.ruleVersion ?? '')} · 生成于 ${escapeHtml(whenText)}</span>
  </header>

  <div class="hero">
    <div class="total">${escapeHtml(report.displayTotal)}</div>
    <div>
      <div class="grade" data-band="${escapeHtml(report.grade.band)}">${escapeHtml(report.grade.band)} · ${escapeHtml(report.grade.label)}</div>
      <div class="sub">${escapeHtml(report.total.toFixed(1))} / 100（内部一位小数，展示四舍五入） · 目标方向：${escapeHtml(roleName)}</div>
    </div>
  </div>

  ${profileFacts(profile)}

  <h2 class="sec">维度拆解</h2>
  <table>
    <thead><tr><th>维度</th><th class="num">权重</th><th class="num">得分</th><th class="num">加权贡献</th></tr></thead>
    <tbody>${dimRows}</tbody>
  </table>

  <h2 class="sec">评分明细</h2>
  ${report.dimensions.map(dimensionSection).join('\n')}

  ${warnings}

  <footer class="rpt-foot">
    本报告由「简历评分 · 本地版」生成：评分完全由确定性规则计算，同样的输入永远得到同样的分数；
    简历内容只在这台电脑上处理，未上传到任何服务器。
  </footer>
</main>
</body>
</html>
`;
}

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value ?? '');
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 报告文件名：简历评分报告-2026-12-08-82分.html */
export function reportFileName(report, when = new Date()) {
  const date = new Date(when);
  const pad = (num) => String(num).padStart(2, '0');
  const stamp = Number.isNaN(date.getTime())
    ? 'report'
    : `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  return `简历评分报告-${stamp}-${report.displayTotal}分.html`;
}
