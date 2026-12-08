/**
 * 简历评分 · 本地版 页面逻辑
 *
 * 原则：
 * 1. 页面不实现任何评分规则，只负责「收集输入 → 组成 ResumeProfile → 调用内核 → 渲染」。
 * 2. 每次改动都重新跑一次内核（纯函数，毫秒级），所以右栏永远和 CLI 同源同分。
 * 3. 不保存任何数据：状态只在内存里，刷新即清空。
 */

import {
  DIMENSION_LABELS,
  MISSING_SCORE,
  ROLE_LABEL,
  TIER_LABEL,
  TIER_SCORE,
  lookupSchool,
  scoreResume,
} from '../lib/scoring/index.ts';
import { SCHOOLS } from '../data/schools.ts';
import { SKILLS } from '../data/role-requirements.ts';
import { MAJOR_RULES } from '../data/major-map.ts';
import { buildReportHtml, reportFileName } from './report-html.js';
import { archiveFileName, diffReports, parseArchive, toArchive } from './archive.js';
import { parseResumeText } from '../lib/parse/resume-fields.ts';

/* ============================ 状态 ============================ */

let seq = 0;
const nextId = () => `n${++seq}`;

function blankEntry(kind) {
  return {
    id: nextId(),
    kind,
    company: '',
    role: '',
    start: '',
    end: '',
    months: '',
    relevance: 'medium',
    bullets: '',
  };
}

function blankProject() {
  return {
    id: nextId(),
    name: '',
    role: '',
    stack: '',
    metrics: '',
    links: '',
    awards: '',
    teamSize: '',
    isOnline: false,
  };
}

function blankCert() {
  return { id: nextId(), name: '', level: '' };
}

const TARGET_ROLES = Object.keys(ROLE_LABEL);
const TIERS = Object.keys(TIER_LABEL);

function freshState() {
  return {
    school: '',
    schoolTier: '',
    degree: '',
    studyMode: 'fullTime',
    qsRank: '',
    major: '',
    gpa: '',
    gpaScale: '',
    rankPct: '',
    minor: '',
    relatedCourses: '',
    targetRole: '',
    entries: [],
    projects: [],
    skills: [],
    certificates: [],
    absent: { internship: false, campus: false, skills: false, projects: false },
  };
}

let state = freshState();

/**
 * 层级下拉是否还跟着学校名自动走。
 *
 * 用户一旦自己在「层级」里选了，就关掉自动填充（他的选择优先）；
 * 把下拉切回第一项「自动识别」就重新打开。默认是开的。
 */
let tierAuto = true;

/* ============================ 工具 ============================ */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('data-')) node.setAttribute(key, value);
    else if (key === 'value') node.value = value;
    else if (key === 'checked') node.checked = Boolean(value);
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function labelField(text, control, className = '') {
  return el('label', { class: `field ${className}`.trim() }, [el('span', { class: 'field-label', text }), control]);
}

function textInput(attrs = {}) {
  return el('input', { type: 'text', ...attrs });
}

function selectInput(options, attrs = {}) {
  const node = el('select', attrs);
  for (const [value, label] of options) node.append(el('option', { value, text: label }));
  return node;
}

function splitList(raw) {
  return String(raw ?? '')
    .split(/[,，、\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitLines(raw) {
  return String(raw ?? '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function numOrNull(raw) {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function debounce(fn, wait) {
  let timer = null;
  return (...args) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, wait);
  };
}

/* ============================ 状态 → ResumeProfile ============================ */

function entryHasContent(entry) {
  return (
    entry.company.trim() !== '' ||
    entry.role.trim() !== '' ||
    entry.start !== '' ||
    entry.end !== '' ||
    String(entry.months).trim() !== '' ||
    entry.bullets.trim() !== ''
  );
}

function projectHasContent(project) {
  return (
    project.name.trim() !== '' ||
    project.role.trim() !== '' ||
    project.stack.trim() !== '' ||
    project.metrics.trim() !== '' ||
    project.links.trim() !== '' ||
    project.awards.trim() !== ''
  );
}

function toExperience(entry) {
  const out = { kind: entry.kind, role: entry.role.trim() };
  if (!out.role) out.role = entry.kind === 'campus' ? '校园经历' : '实习经历';
  if (entry.company.trim()) out.company = entry.company.trim();
  if (entry.start) out.start = entry.start;
  if (entry.end) out.end = entry.end;
  const months = numOrNull(entry.months);
  if (months !== null) out.months = months;
  if (entry.kind === 'internship' && entry.relevance) out.relevance = entry.relevance;
  const bullets = splitLines(entry.bullets);
  if (bullets.length > 0) out.bullets = bullets;
  return out;
}

function toProject(project) {
  const out = { name: project.name.trim() || '未命名项目' };
  if (project.role.trim()) out.role = project.role.trim();
  const stack = splitList(project.stack);
  if (stack.length > 0) out.stack = stack;
  const metrics = splitLines(project.metrics);
  if (metrics.length > 0) out.metrics = metrics;
  const links = splitList(project.links);
  if (links.length > 0) out.links = links;
  const awards = splitList(project.awards);
  if (awards.length > 0) out.awards = awards;
  const teamSize = numOrNull(project.teamSize);
  if (teamSize !== null) out.teamSize = teamSize;
  if (project.isOnline) out.isOnline = true;
  return out;
}

function toProfile() {
  const education = {};
  if (state.school.trim()) education.school = state.school.trim();
  if (state.schoolTier) education.schoolTier = state.schoolTier;
  if (state.degree) education.degree = state.degree;
  if (state.major.trim()) education.major = state.major.trim();
  if (state.studyMode) education.studyMode = state.studyMode;

  const gpa = numOrNull(state.gpa);
  if (gpa !== null) education.gpa = gpa;
  const gpaScale = numOrNull(state.gpaScale);
  if (gpaScale !== null) education.gpaScale = gpaScale;
  const rankPct = numOrNull(state.rankPct);
  if (rankPct !== null) education.rankPct = rankPct;
  const qsRank = numOrNull(state.qsRank);
  if (qsRank !== null) education.qsRank = qsRank;

  const minor = splitList(state.minor);
  if (minor.length > 0) education.minor = minor;
  const courses = splitList(state.relatedCourses);
  if (courses.length > 0) education.relatedCourses = courses;

  const profile = { education };

  // 「确认没有」优先于已填内容：勾了确认没有，就不把残留条目算进去（内容保留在界面上，取消勾选即可恢复）。
  if (state.absent.internship && state.absent.campus) profile.experiences = [];
  else {
    const experiences = state.entries.filter(entryHasContent).map(toExperience);
    if (experiences.length > 0) profile.experiences = experiences;
  }

  if (state.absent.skills) profile.skills = [];
  else {
    const skills = state.skills.map((skill) => ({ name: skill.name, evidence: skill.evidence }));
    if (skills.length > 0) profile.skills = skills;
  }

  const certificates = state.certificates
    .filter((cert) => cert.name.trim() !== '')
    .map((cert) => {
      const item = { name: cert.name.trim() };
      if (cert.level.trim()) item.level = cert.level.trim();
      return item;
    });
  if (certificates.length > 0) profile.certificates = certificates;

  if (state.absent.projects) profile.projects = [];
  else {
    const projects = state.projects.filter(projectHasContent).map(toProject);
    if (projects.length > 0) profile.projects = projects;
  }

  if (state.targetRole) profile.targetRole = state.targetRole;

  return profile;
}

/* ============================ 渲染：右栏 ============================ */

const renderScore = debounce(renderScoreNow, 120);

function renderScoreNow() {
  const profile = toProfile();

  let report;
  try {
    report = scoreResume(profile);
  } catch (error) {
    // 内核出错也不能让整页白掉：错误显示在右栏，其他交互仍然可用。
    console.error('[resume-score] 评分失败', error);
    $('#p-total').textContent = '!';
    $('#p-total-decimal').textContent = '';
    $('#p-role-note').textContent = `评分出错了：${error instanceof Error ? error.message : String(error)}`;
    return;
  }

  // 供调试 / 自动化校验：与 CLI 对比同一份 profile 的分数
  window.__resumeScoreDebug = { profile, report, tierAuto, schoolTier: state.schoolTier };

  renderPanel(report, profile);
  renderCardScores(report);
  renderCompare(report);

  const hasContent =
    Object.keys(profile.education).filter((key) => key !== 'studyMode').length > 0 ||
    profile.experiences !== undefined ||
    profile.skills !== undefined ||
    profile.projects !== undefined ||
    profile.certificates !== undefined;

  $('#p-total').textContent = String(report.displayTotal);
  $('#p-total-decimal').textContent = report.total.toFixed(1);
  if (!hasContent) {
    $('#p-role-note').textContent = '还没有填写内容：五个维度都按「缺失」的中性分计，总分因此是 60。';
  }
}

function renderPanel(report, profile) {
  const gradeEl = $('#p-grade');
  gradeEl.textContent = `${report.grade.band} · ${report.grade.label}`;
  gradeEl.dataset.band = report.grade.band;

  const roleNote = $('#p-role-note');
  if (report.meta.targetRole) {
    const name = ROLE_LABEL[report.meta.targetRole] ?? report.meta.targetRole;
    roleNote.textContent = report.meta.roleInferred
      ? `目标方向：${name}（按专业推断，可在下方修改）`
      : `目标方向：${name}（你指定的）`;
  } else if (profile.education && Object.keys(profile.education).length > 0) {
    roleNote.textContent = '目标方向：未确定（请在下方选择，否则技能覆盖度按中性 60 计）';
  }

  const dimsList = $('#p-dims');
  dimsList.replaceChildren(
    ...report.dimensions.map((dim) => {
      const statusText =
        dim.status === 'missing' ? `缺失 · 按 ${MISSING_SCORE} 计` : dim.status === 'absent' ? '确认没有 · 底分' : '';
      return el('li', {}, [
        el('div', { class: 'dim-top' }, [
          el('span', { class: 'dim-label', text: `${dim.label}（${dim.weight}%）` }),
          statusText ? el('span', { class: 'dim-status', 'data-status': dim.status, text: statusText }) : null,
          el('span', { class: 'dim-score', text: String(dim.score) }),
        ]),
        el('div', { class: 'bar' }, [
          el('i', { 'data-status': dim.status, style: `width:${Math.max(0, Math.min(100, dim.score))}%` }),
        ]),
        el('div', { class: 'dim-meta', text: `加权贡献 +${dim.weighted.toFixed(2)} 分` }),
      ]);
    }),
  );

  const reasonItems = [];
  for (const dim of report.dimensions) {
    for (const item of dim.deductions) reasonItems.push({ dim, kind: 'deduction', text: item });
    for (const item of dim.missingReasons) reasonItems.push({ dim, kind: 'missing', text: item });
  }

  const reasonsList = $('#p-reasons');
  if (reasonItems.length === 0) {
    reasonsList.replaceChildren(el('li', { class: 'muted', text: '五个维度都有内容，没有缺失或扣分项。' }));
  } else {
    reasonsList.replaceChildren(
      ...reasonItems.slice(0, 12).map((item) =>
        el('li', { class: item.kind === 'deduction' ? 'is-deduction' : 'is-missing' }, [
          el('span', { class: 'reason-dim', text: DIMENSION_LABELS[item.dim.key] ?? item.dim.key }),
          ' · ',
          item.text,
        ]),
      ),
    );
    if (reasonItems.length > 12) {
      reasonsList.append(el('li', { class: 'muted', text: `还有 ${reasonItems.length - 12} 条未展开` }));
    }
  }

  const warningsBox = $('#p-warnings');
  const warnings = report.warnings;
  if (warnings.length === 0) {
    warningsBox.hidden = true;
    warningsBox.replaceChildren();
  } else {
    warningsBox.hidden = false;
    warningsBox.replaceChildren(el('ul', {}, warnings.map((text) => el('li', { text }))));
  }
}

function renderCardScores(report) {
  for (const dim of report.dimensions) {
    const node = $(`[data-card-score="${dim.key}"]`);
    if (!node) continue;
    node.classList.toggle('is-missing', dim.status === 'missing');
    node.classList.toggle('is-absent', dim.status === 'absent');
    node.textContent =
      dim.status === 'missing'
        ? `${dim.score} · 未填写`
        : dim.status === 'absent'
          ? `${dim.score} · 确认没有`
          : `${dim.score}`;
  }
}

/* ============================ 渲染：学校提示 ============================ */

function renderSchoolHint() {
  const hint = $('#school-hint');
  hint.classList.remove('hint-warn');

  if (!state.school.trim()) {
    hint.classList.remove('hint-approx');
    hint.textContent = '院校库收录全国 2890 所高校：C9 / 985 / 211 / 双一流 为官方档，一本 / 二本为近似档。填了校名会自动把层级填进右边的下拉。';
    return;
  }

  const match = lookupSchool(state.school);

  // 手动 / 导入得到的层级：以表单里的值为准
  if (!tierAuto) {
    hint.classList.remove('hint-approx');
    const label = TIER_LABEL[state.schoolTier] ?? '未选择';
    const scoreText = state.schoolTier ? `${TIER_SCORE[state.schoolTier]} 分` : '按缺失 60 分计';
    if (match.tier && match.tier === state.schoolTier) {
      hint.textContent = `层级：「${label}」（${scoreText}），和院校库识别一致；把下拉切回「自动识别」可以让它继续跟着校名走。`;
      return;
    }
    if (match.tier) {
      hint.classList.add('hint-warn');
      hint.textContent = `层级：当前是「${label}」（${scoreText}），院校库识别为「${TIER_LABEL[match.tier]}」——按当前这个算；切回「自动识别」可恢复跟随。`;
      return;
    }
    hint.textContent = `层级：当前是「${label}」（${scoreText}）；院校库没收录这所学校，所以只能由你指定。`;
    return;
  }

  if (match.tier) {
    const parts = [`已自动填入层级：「${TIER_LABEL[match.tier]}」（${TIER_SCORE[match.tier]} 分）`];
    if (match.matched && match.matched !== state.school.trim()) parts.push(`识别为「${match.matched}」`);
    if (match.note) parts.push(match.note);
    if (match.approximate) {
      hint.classList.add('hint-approx');
      parts.push('这是按校名推算的近似档次（一本/二本没有官方名单），不对的话直接在「层级」下拉里改');
    } else {
      hint.classList.remove('hint-approx');
    }
    hint.textContent = parts.join('；');
    return;
  }

  hint.classList.remove('hint-approx');
  hint.classList.add('hint-warn');
  hint.textContent = `${match.reason ?? '未识别到层级'}；不选就按缺失 60 分计——直接在上面的「层级」下拉里挑一个。`;
}

/**
 * 把学校名识别出来的层级写进下拉框（识别错误时用户可直接改）。
 *
 * 只改 DOM 的值，不触发 change 事件，避免和「用户手动选择」的逻辑打架。
 */
function syncTierFromSchool() {
  const select = $('#f-tier');
  if (!select) return;

  if (!tierAuto) {
    select.value = state.schoolTier || '';
    return;
  }

  const tier = state.school.trim() ? lookupSchool(state.school).tier : null;
  state.schoolTier = tier ?? '';
  select.value = state.schoolTier;
}

/* ============================ 渲染：动态列表 ============================ */

function entryRow(entry, index) {
  const isIntern = entry.kind === 'internship';
  const row = el('div', { class: 'entry', 'data-entry-id': entry.id }, []);

  row.append(
    el('div', { class: 'entry-head' }, [
      el('span', { class: 'entry-title', text: `${isIntern ? '实习' : '校园'} ${index + 1}` }),
      el('button', { type: 'button', class: 'btn btn-icon btn-danger', 'data-remove-entry': entry.id, text: '删除' }),
    ]),
  );

  const grid = el('div', { class: 'entry-grid' }, []);

  if (isIntern) {
    grid.append(
      labelField('公司 / 组织', textInput({ 'data-entry-field': 'company', placeholder: '例如：字节跳动', value: entry.company })),
    );
  }
  grid.append(
    labelField(
      isIntern ? '岗位' : '职务 / 角色',
      textInput({ 'data-entry-field': 'role', placeholder: isIntern ? '例如：后端开发实习生' : '例如：学生会技术部部长', value: entry.role }),
    ),
  );
  grid.append(
    el('div', { class: 'field' }, [
      el('span', { class: 'field-label', text: '起止时间' }),
      el('div', { class: 'row-inline' }, [
        el('input', { type: 'month', 'data-entry-field': 'start', value: entry.start }),
        el('span', { class: 'muted', text: '至' }),
        el('input', { type: 'month', 'data-entry-field': 'end', value: entry.end }),
      ]),
    ]),
  );
  grid.append(
    labelField('时长（月，留空按起止推算）', el('input', { type: 'number', min: '0', step: '1', 'data-entry-field': 'months', placeholder: '例如：6', value: entry.months })),
  );
  if (isIntern) {
    const relevance = selectInput(
      [
        ['high', '高（就是目标岗位）'],
        ['medium', '中（相关方向）'],
        ['low', '低（关系不大）'],
      ],
      { 'data-entry-field': 'relevance' },
    );
    relevance.value = entry.relevance;
    grid.append(labelField('与目标方向的相关度', relevance));
  }
  grid.append(
    labelField(
      '做了什么（一行一条，带数字更好）',
      el('textarea', { 'data-entry-field': 'bullets', rows: '3', placeholder: '负责推荐接口的缓存层改造，P99 从 120ms 降到 35ms', class: 'span-2' }, [entry.bullets]),
      'span-2',
    ),
  );

  row.append(grid);
  return row;
}

function renderEntries() {
  for (const kind of ['internship', 'campus']) {
    const container = $(`#list-${kind}`);
    const items = state.entries.filter((entry) => entry.kind === kind);
    const target = container;
    target.replaceChildren();
    if (items.length === 0) {
      target.append(el('p', { class: 'empty-slot', text: kind === 'internship' ? '还没有添加实习经历' : '还没有添加校园经历' }));
    } else {
      target.append(...items.map((entry, index) => entryRow(entry, index)));
    }
  }
  for (const kind of ['internship', 'campus']) {
    const checkbox = $(`[data-absent="${kind}"]`);
    if (checkbox) checkbox.checked = state.absent[kind];
  }
}

function projectRow(project, index) {
  const row = el('div', { class: 'entry', 'data-project-id': project.id }, []);
  row.append(
    el('div', { class: 'entry-head' }, [
      el('span', { class: 'entry-title', text: `项目 ${index + 1}` }),
      el('button', { type: 'button', class: 'btn btn-icon btn-danger', 'data-remove-project': project.id, text: '删除' }),
    ]),
  );

  const grid = el('div', { class: 'entry-grid' }, [
    labelField('项目名称', textInput({ 'data-project-field': 'name', placeholder: '例如：校园二手交易平台', value: project.name })),
    labelField('你的角色', textInput({ 'data-project-field': 'role', placeholder: '例如：后端负责人', value: project.role })),
    labelField('技术栈（逗号分隔）', textInput({ 'data-project-field': 'stack', placeholder: 'Java, Spring Boot, MySQL', value: project.stack })),
    labelField(
      '量化结果（一行一条）',
      el('textarea', { 'data-project-field': 'metrics', rows: '2' }, [project.metrics]),
    ),
    labelField('链接（GitHub / 上线地址，逗号分隔）', textInput({ 'data-project-field': 'links', placeholder: 'https://github.com/...', value: project.links })),
    labelField('奖项（逗号分隔）', textInput({ 'data-project-field': 'awards', placeholder: '例如：校级开源比赛二等奖', value: project.awards })),
  ]);

  const more = el('details', { class: 'more' }, [
    el('summary', { text: '更多（项目人数 / 是否上线）' }),
    el('div', { class: 'entry-grid' }, [
      labelField('项目人数', el('input', { type: 'number', min: '1', step: '1', 'data-project-field': 'teamSize', placeholder: '例如：4', value: project.teamSize })),
      labelField(
        '是否已上线',
        selectInput(
          [
            ['', '未说明'],
            ['yes', '已上线'],
            ['no', '未上线'],
          ],
          { 'data-project-online': project.id },
        ),
      ),
    ]),
  ]);
  more.querySelector('select').value = project.isOnline === true ? 'yes' : project.isOnline === false ? 'no' : '';

  row.append(grid, more);
  return row;
}

function renderProjects() {
  const container = $('#project-list');
  container.replaceChildren();
  if (state.projects.length === 0) {
    container.append(el('p', { class: 'empty-slot', text: '还没有添加项目' }));
  } else {
    container.append(...state.projects.map((project, index) => projectRow(project, index)));
  }
  const checkbox = $('[data-absent="projects"]');
  if (checkbox) checkbox.checked = state.absent.projects;
}

const EVIDENCE_LABEL = [
  ['used', '用过'],
  ['certified', '有证书'],
  ['listed', '只罗列'],
];

function renderSkills() {
  const container = $('#skill-tags');
  container.replaceChildren();
  if (state.skills.length === 0) {
    container.append(el('p', { class: 'empty-slot', text: '还没有添加技能，输入后按回车' }));
  } else {
    container.append(
      ...state.skills.map((skill, index) => {
        const tag = el('span', { class: 'tag' }, [el('span', { text: skill.name })]);
        const select = selectInput(EVIDENCE_LABEL, { 'data-skill-evidence': String(index), 'aria-label': `${skill.name} 的证据强度` });
        select.value = skill.evidence;
        tag.append(select);
        tag.append(el('button', { type: 'button', class: 'tag-remove', 'data-remove-skill': String(index), 'aria-label': `删除 ${skill.name}`, text: '×' }));
        return tag;
      }),
    );
  }
  const checkbox = $('[data-absent="skills"]');
  if (checkbox) checkbox.checked = state.absent.skills;
}

function certRow(cert) {
  return el('div', { class: 'entry', 'data-cert-id': cert.id }, [
    el('div', { class: 'entry-grid' }, [
      labelField('证书 / 语言', textInput({ 'data-cert-field': 'name', placeholder: '例如：CET-6', value: cert.name, list: 'dl-certs' })),
      labelField('等级 / 分数（可选）', textInput({ 'data-cert-field': 'level', placeholder: '例如：580', value: cert.level })),
    ]),
    el('button', { type: 'button', class: 'btn btn-icon btn-danger', 'data-remove-cert': cert.id, text: '删除' }),
  ]);
}

function renderCerts() {
  const container = $('#cert-list');
  container.replaceChildren();
  if (state.certificates.length === 0) {
    container.append(el('p', { class: 'empty-slot', text: '还没有添加证书' }));
  } else {
    container.append(...state.certificates.map(certRow));
  }
}

function renderStructure() {
  renderEntries();
  renderProjects();
  renderSkills();
  renderCerts();
  syncBoundFields();
}

/** 把 state 回填到静态表单控件（示例 / 清空时用） */
function syncBoundFields() {
  for (const node of $$('[data-bind]')) {
    const key = node.dataset.bind;
    node.value = state[key] ?? '';
  }
  for (const node of $$('[data-absent]')) {
    const checked = Boolean(state.absent[node.dataset.absent]);
    node.checked = checked;
    // 勾了「确认没有」就把整块内容淡化，提示这些内容不会计入分数（内容本身保留，取消勾选即恢复）。
    const block = node.closest('.sub-block');
    if (block) block.classList.toggle('is-absent', checked);
  }
  $('#p-role').value = state.targetRole;
}

/* ============================ 交互绑定 ============================ */

function scheduleRender() {
  renderSchoolHint();
  renderScore();
}

function setField(key, value) {
  state[key] = value;
  // 改校名后重新识别并写进「层级」下拉；改层级本身不需要同步
  if (key === 'school') syncTierFromSchool();
  scheduleRender();
}

function bindStaticForm() {
  document.addEventListener('input', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const bind = target.dataset.bind;
    if (bind) {
      // 用户自己动了「层级」下拉：从此以他的选择为准；切回第一项恢复自动
      if (bind === 'schoolTier') {
        tierAuto = target.value === '';
        setField(bind, target.value);
        // 刚切回「自动识别」时立刻按校名重新填上
        if (tierAuto) syncTierFromSchool();
        renderSchoolHint();
        return;
      }
      setField(bind, target.value);
      return;
    }
    if (target.id === 'f-skill-input') return;

    const entryField = target.dataset.entryField;
    if (entryField) {
      const row = target.closest('[data-entry-id]');
      const entry = state.entries.find((item) => item.id === row?.dataset.entryId);
      if (entry) {
        entry[entryField] = target.value;
        scheduleRender();
      }
      return;
    }

    const projectField = target.dataset.projectField;
    if (projectField) {
      const row = target.closest('[data-project-id]');
      const project = state.projects.find((item) => item.id === row?.dataset.projectId);
      if (project) {
        project[projectField] = target.value;
        scheduleRender();
      }
      return;
    }

    const certField = target.dataset.certField;
    if (certField) {
      const row = target.closest('[data-cert-id]');
      const cert = state.certificates.find((item) => item.id === row?.dataset.certId);
      if (cert) {
        cert[certField] = target.value;
        scheduleRender();
      }
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const absentKind = target.dataset.absent;
    if (absentKind) {
      state.absent[absentKind] = target.checked;
      syncBoundFields();
      scheduleRender();
      return;
    }

    const onlineId = target.dataset.projectOnline;
    if (onlineId) {
      const project = state.projects.find((item) => item.id === onlineId);
      if (project) {
        project.isOnline = target.value === 'yes' ? true : target.value === 'no' ? false : undefined;
        scheduleRender();
      }
      return;
    }

    const skillIndex = target.dataset.skillEvidence;
    if (skillIndex !== undefined) {
      const skill = state.skills[Number(skillIndex)];
      if (skill) {
        skill.evidence = target.value;
        scheduleRender();
      }
    }
  });

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const addEntry = target.closest('[data-add-entry]');
    if (addEntry) {
      state.entries.push(blankEntry(addEntry.dataset.addEntry));
      renderEntries();
      scheduleRender();
      return;
    }

    const removeEntry = target.closest('[data-remove-entry]');
    if (removeEntry) {
      state.entries = state.entries.filter((item) => item.id !== removeEntry.dataset.removeEntry);
      renderEntries();
      scheduleRender();
      return;
    }

    const addProject = target.closest('[data-add-project]');
    if (addProject) {
      state.projects.push(blankProject());
      renderProjects();
      scheduleRender();
      return;
    }

    const removeProject = target.closest('[data-remove-project]');
    if (removeProject) {
      state.projects = state.projects.filter((item) => item.id !== removeProject.dataset.removeProject);
      renderProjects();
      scheduleRender();
      return;
    }

    const removeSkill = target.closest('[data-remove-skill]');
    if (removeSkill) {
      state.skills.splice(Number(removeSkill.dataset.removeSkill), 1);
      renderSkills();
      scheduleRender();
      return;
    }

    const removeCert = target.closest('[data-remove-cert]');
    if (removeCert) {
      state.certificates = state.certificates.filter((item) => item.id !== removeCert.dataset.removeCert);
      renderCerts();
      scheduleRender();
      return;
    }

    if (target.id === 'btn-add-cert') {
      state.certificates.push(blankCert());
      renderCerts();
      scheduleRender();
      return;
    }

    if (target.id === 'btn-sample') {
      loadSample();
      return;
    }
    if (target.id === 'btn-reset') {
      resetAll();
    }
  });

  $('#f-skill-input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addSkill($('#f-skill-input').value);
  });

  $('#f-skill-input').addEventListener('change', (event) => {
    // 从 datalist 选中 / 输入后失焦时直接加入，省一次回车
    const input = event.target;
    if (input.value.trim()) addSkill(input.value);
  });

  $('#p-role').addEventListener('change', (event) => {
    state.targetRole = event.target.value;
    scheduleRender();
  });
}

function addSkill(raw) {
  // 允许一次粘贴多个：逗号 / 顿号 / 斜杠 / 换行都当分隔符（"Java/Spring Boot" 例外见下）
  const pieces = String(raw ?? '')
    .split(/[,，、;；\n]+/)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '');
  if (pieces.length === 0) return;

  const existing = new Set(state.skills.map((skill) => skill.name.toLowerCase()));
  let added = 0;
  for (const name of pieces) {
    if (existing.has(name.toLowerCase())) continue;
    existing.add(name.toLowerCase());
    state.skills.push({ name, evidence: 'used' });
    added += 1;
  }

  $('#f-skill-input').value = '';
  if (added > 0) {
    renderSkills();
    scheduleRender();
  }
}

/* ============================ 数据填充 ============================ */

function fillDatalists() {
  const schoolOptions = [];
  for (const record of SCHOOLS) {
    schoolOptions.push(el('option', { value: record.name }));
    for (const alias of record.aliases ?? []) schoolOptions.push(el('option', { value: alias }));
  }
  $('#dl-schools').replaceChildren(...schoolOptions);

  const majorOptions = [];
  for (const rule of MAJOR_RULES) for (const keyword of rule.keywords) majorOptions.push(el('option', { value: keyword }));
  $('#dl-majors').replaceChildren(...majorOptions);

  const skillOptions = [];
  for (const skill of SKILLS) {
    skillOptions.push(el('option', { value: skill.name }));
    for (const alias of skill.aliases) if (alias.length > 1) skillOptions.push(el('option', { value: alias }));
  }
  $('#dl-skills').replaceChildren(...skillOptions);

  $('#dl-certs').replaceChildren(
    ...['CET-6', 'CET-4', '雅思 6.5+', '托福 90+', '软考中级', '软考高级', '计算机二级', '计算机三级', 'CPA', 'CFA', '普通话'].map((value) =>
      el('option', { value }),
    ),
  );
}

function fillSelects() {
  const tierSelect = $('#f-tier');
  for (const tier of TIERS) tierSelect.append(el('option', { value: tier, text: `${TIER_LABEL[tier]}（${TIER_SCORE[tier]} 分）` }));

  const roleSelect = $('#p-role');
  for (const role of TARGET_ROLES) roleSelect.append(el('option', { value: role, text: ROLE_LABEL[role] }));
}

function loadSample() {
  state = freshState();
  state.school = '南京大学';
  state.degree = '本科';
  state.major = '软件工程';
  state.gpa = '3.8';
  state.gpaScale = '4';
  state.targetRole = 'back_end';
  state.entries = [
    {
      ...blankEntry('internship'),
      company: '字节跳动',
      role: '后端开发实习生',
      start: '2025-03',
      end: '2025-08',
      months: '6',
      relevance: 'high',
      bullets: '负责推荐接口的缓存层改造，P99 从 120ms 降到 35ms\n独立完成 3 个内部工具的接口开发，覆盖 2000+ 次/日调用',
    },
    {
      ...blankEntry('campus'),
      role: '学生会技术部部长',
      start: '2024-09',
      end: '2025-06',
      months: '10',
      bullets: '带 6 人小组维护院系官网，累计服务 3000+ 学生',
    },
  ];
  state.projects = [
    {
      ...blankProject(),
      name: '校园二手交易平台',
      role: '后端负责人',
      stack: 'Java, Spring Boot, MySQL, Redis',
      metrics: '注册用户 3000+\n日活 400',
      links: 'https://github.com/example/campus-market',
      teamSize: '4',
      isOnline: true,
    },
    {
      ...blankProject(),
      name: '分布式限流组件',
      role: '独立开发',
      stack: 'Java, Redis',
      metrics: 'QPS 5000',
      links: 'https://github.com/example/rate-limiter',
      awards: '校级开源比赛二等奖',
    },
  ];
  state.skills = [
    { name: 'Java', evidence: 'used' },
    { name: 'Spring Boot', evidence: 'used' },
    { name: 'MySQL', evidence: 'used' },
    { name: 'Redis', evidence: 'used' },
    { name: 'Linux', evidence: 'listed' },
    { name: 'Git', evidence: 'used' },
    { name: 'Docker', evidence: 'listed' },
  ];
  state.certificates = [{ id: nextId(), name: 'CET-6', level: '580' }];

  tierAuto = true;
  renderStructure();
  syncTierFromSchool();
  renderSchoolHint();
  renderScoreNow();
  if (window.__resumeScoreDebug?.report) {
    $('#rule-version').textContent = `规则版本 ${window.__resumeScoreDebug.report.meta.ruleVersion}`;
  }
}

function resetAll() {
  state = freshState();
  tierAuto = true;
  renderStructure();
  syncTierFromSchool();
  renderSchoolHint();
  renderScoreNow();
}

/* ============================ 从 PDF 简历导入 ============================ */

const MAX_PDF_BYTES = 8 * 1024 * 1024;

/*
 * 静态构建（npm run build）会在 index.html 的 <head> 里写一个 meta 标记。
 * 有它就直接走浏览器解析：静态托管通常不响应 POST（既不给 405，也不报错，
 * 请求就那么挂着），只靠 try/catch 是发现不了的。
 */
const STATIC_BUILD = document.querySelector('meta[name="resume-score-build"]')?.content === 'static';
const PARSE_API_TIMEOUT_MS = 2500;

function setImportStatus(text, tone = '') {
  const node = $('#import-status');
  node.hidden = !text;
  node.textContent = text ?? '';
  if (tone) node.dataset.tone = tone;
  else node.removeAttribute('data-tone');
}

async function requestParsePdf(file) {
  if (STATIC_BUILD) return parsePdfInBrowser(file);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PARSE_API_TIMEOUT_MS);
  let response = null;
  try {
    response = await fetch('/api/parse-pdf', {
      method: 'POST',
      headers: { 'content-type': 'application/pdf' },
      body: file,
      signal: controller.signal,
    });
  } catch {
    // 没有后端（静态托管），或者后端把请求挂住了：改在浏览器里解析
    return parsePdfInBrowser(file);
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 404 || response.status === 405) return parsePdfInBrowser(file);

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || payload.ok !== true) {
    throw new Error(payload?.error ?? `服务端返回 ${response.status}`);
  }
  return payload.parse;
}

/**
 * 静态版的解析路径：浏览器里解压 PDF 文字层 → 同一条规则抽字段。
 * 和 Node 端走的是同一份 lib/parse/pdf.ts + resume-fields.ts，结果一致。
 */
async function parsePdfInBrowser(file) {
  const { extractPdfTextInBrowser } = await import('./pdf-browser.js');
  const buffer = new Uint8Array(await file.arrayBuffer());
  const extracted = await extractPdfTextInBrowser(buffer);

  if (!extracted.hasTextLayer) {
    throw new Error('这份 PDF 没有文字层（多半是扫描件或图片版）：请用 Word / WPS 另存为 PDF 再传');
  }

  const parsed = parseResumeText(extracted.text);
  return {
    pageCount: extracted.pageCount,
    hasTextLayer: true,
    charCount: extracted.text.length,
    warnings: extracted.warnings,
    text: extracted.text,
    fields: parsed.profile,
    hits: parsed.hits,
    notes: parsed.notes,
  };
}

/**
 * 把识别结果填进表单：**只填空位**。
 * 已经填好的字段、条目、技能一律不动（宁可少填，也不能把学生手写的东西冲掉）。
 */
function applyParsed(parsed) {
  const filled = [];
  const skipped = [];
  const fields = parsed.fields ?? {};
  const education = fields.education ?? {};

  const fillText = (key, value, label) => {
    if (value === undefined || value === null || String(value).trim() === '') return;
    if (String(state[key] ?? '').trim() !== '') {
      skipped.push(label);
      return;
    }
    state[key] = String(value);
    filled.push(label);
  };

  fillText('school', education.school, '学校');
  fillText('schoolTier', education.schoolTier, '学校层级');
  fillText('degree', education.degree, '学历层次');
  fillText('major', education.major, '专业');
  fillText('gpa', education.gpa, 'GPA');
  fillText('gpaScale', education.gpaScale, 'GPA 满分');
  fillText('rankPct', education.rankPct, '专业排名');
  if (Array.isArray(education.relatedCourses) && education.relatedCourses.length > 0) {
    fillText('relatedCourses', education.relatedCourses.join('、'), '相关课程');
  }
  if (Array.isArray(education.minor) && education.minor.length > 0) {
    fillText('minor', education.minor.join('、'), '辅修');
  }

  // 经历：保留已有内容，相同公司+岗位视为同一条，不重复添加
  const existingEntries = state.entries.filter(entryHasContent);
  for (const item of fields.experiences ?? []) {
    const duplicate = existingEntries.some((entry) => entry.company.trim() === item.company?.trim() && entry.role.trim() === item.role?.trim());
    if (duplicate) {
      skipped.push(`经历「${item.company ?? item.role}」`);
      continue;
    }
    existingEntries.push({
      ...blankEntry(item.kind === 'campus' ? 'campus' : 'internship'),
      ...(item.kind === 'campus' ? { kind: 'campus' } : {}),
      company: item.company ?? '',
      role: item.role ?? '',
      start: item.start ?? '',
      end: item.end ?? '',
      months: item.months === undefined ? '' : String(item.months),
      relevance: item.relevance ?? 'high',
      bullets: Array.isArray(item.bullets) ? item.bullets.join('\n') : '',
    });
    filled.push(`经历「${item.company ?? item.role ?? '未命名'}」`);
  }
  if ((fields.experiences ?? []).length > 0) {
    state.entries = existingEntries;
    state.absent.internship = false;
    state.absent.campus = false;
  }

  // 项目：同名视为同一个项目
  const existingProjects = state.projects.filter(projectHasContent);
  for (const item of fields.projects ?? []) {
    const duplicate = existingProjects.some((project) => project.name.trim() === item.name?.trim());
    if (duplicate) {
      skipped.push(`项目「${item.name}」`);
      continue;
    }
    existingProjects.push({
      ...blankProject(),
      name: item.name ?? '',
      role: item.role ?? '',
      stack: Array.isArray(item.stack) ? item.stack.join(', ') : '',
      metrics: Array.isArray(item.metrics) ? item.metrics.join('\n') : '',
      links: Array.isArray(item.links) ? item.links.join(', ') : '',
      awards: Array.isArray(item.awards) ? item.awards.join('、') : '',
      teamSize: item.teamSize === undefined ? '' : String(item.teamSize),
      isOnline: item.isOnline === true,
    });
    filled.push(`项目「${item.name}」`);
  }
  if ((fields.projects ?? []).length > 0) {
    state.projects = existingProjects;
    state.absent.projects = false;
  }

  // 技能 / 证书：并集去重
  const existingSkills = new Set(state.skills.map((skill) => skill.name.trim().toLowerCase()));
  for (const item of fields.skills ?? []) {
    const name = String(item.name ?? '').trim();
    if (!name) continue;
    if (existingSkills.has(name.toLowerCase())) {
      skipped.push(`技能「${name}」`);
      continue;
    }
    existingSkills.add(name.toLowerCase());
    state.skills.push({ name, evidence: item.evidence ?? 'listed' });
    filled.push(`技能「${name}」`);
  }
  if ((fields.skills ?? []).length > 0) state.absent.skills = false;

  const existingCerts = new Set(state.certificates.map((cert) => cert.name.trim().toLowerCase()).filter(Boolean));
  for (const item of fields.certificates ?? []) {
    const name = String(item.name ?? '').trim();
    if (!name) continue;
    if (existingCerts.has(name.toLowerCase())) {
      skipped.push(`证书「${name}」`);
      continue;
    }
    existingCerts.add(name.toLowerCase());
    state.certificates.push({ id: nextId(), name, level: item.level ?? '' });
    filled.push(`证书「${name}」`);
  }

  return { filled, skipped };
}

function renderImportReport(parsed, applied) {
  const summary = $('#import-summary');
  const hits = $('#import-hits');
  const notes = $('#import-notes');

  const parts = [`读到 ${parsed.pageCount} 页、${parsed.charCount} 个字`];
  parts.push(applied.filled.length > 0 ? `填了 ${applied.filled.length} 个空位` : '没有可填的空位');
  if (applied.skipped.length > 0) parts.push(`跳过 ${applied.skipped.length} 个已填内容`);
  summary.textContent = `${parts.join('，')}。`;

  hits.replaceChildren(
    ...(parsed.hits ?? []).map((hit) =>
      el('li', {}, [
        `${hit.label}：${hit.value}`,
        hit.source ? el('span', { class: 'hit-source', text: `　（原文：${hit.source}）` }) : '',
      ]),
    ),
  );
  hits.hidden = (parsed.hits ?? []).length === 0;

  const notesList = [...(parsed.warnings ?? []), ...(parsed.notes ?? [])];
  notes.replaceChildren(...notesList.map((note) => el('li', { text: note })));
  notes.hidden = notesList.length === 0;

  $('#import-result').hidden = false;

  const textBox = $('#import-text');
  $('#import-text-body').textContent = parsed.text ?? '';
  textBox.hidden = !parsed.text;
}

async function importPdf(file) {
  const dropzone = $('#dropzone');
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    setImportStatus('只认 PDF：请选择 .pdf 文件。', 'error');
    return;
  }
  if (file.size > MAX_PDF_BYTES) {
    setImportStatus(`文件 ${(file.size / 1024 / 1024).toFixed(1)} MB 太大，请控制在 8 MB 以内。`, 'error');
    return;
  }

  dropzone.setAttribute('aria-busy', 'true');
  setImportStatus(`正在解析「${file.name}」…`);
  try {
    const parsed = await requestParsePdf(file);
    const applied = applyParsed(parsed);
    // 解析器给出的层级（院校库命中）当作手动结果，不要再被自动识别覆盖
    tierAuto = !state.schoolTier;
    renderStructure();
    syncTierFromSchool();
    renderSchoolHint();
    renderScoreNow();
    renderImportReport(parsed, applied);
    setImportStatus(
      applied.filled.length > 0
        ? `识别完成：已填 ${applied.filled.length} 个空位，其余保持你原来的内容。请核对一遍再提交。`
        : '识别完成：表单里没有空位可填（内容都在，或者你还没清空）。',
      applied.filled.length > 0 ? 'ok' : 'warn',
    );
  } catch (error) {
    setImportStatus(`没解析成功：${error instanceof Error ? error.message : String(error)}`, 'error');
  } finally {
    dropzone.removeAttribute('aria-busy');
    $('#f-pdf').value = '';
  }
}

function bindImport() {
  const dropzone = $('#dropzone');
  const fileInput = $('#f-pdf');

  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', () => {
    void importPdf(fileInput.files?.[0] ?? null);
  });

  for (const type of ['dragenter', 'dragover']) {
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add('is-drag');
    });
  }
  for (const type of ['dragleave', 'dragend']) {
    dropzone.addEventListener(type, () => dropzone.classList.remove('is-drag'));
  }
  dropzone.addEventListener('drop', (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-drag');
    void importPdf(event.dataTransfer?.files?.[0] ?? null);
  });

  // 拖到卡片外时别让浏览器直接把 PDF 打开（会丢掉已填的表单）
  window.addEventListener('dragover', (event) => event.preventDefault());
  window.addEventListener('drop', (event) => event.preventDefault());
}

/* ==================== 导出报告 / 存档对比（P3） ==================== */

const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024;

/** 当前载入的对比基线（旧存档），只在内存里 */
let baseline = null;

let toolbarNoteTimer = 0;

function setToolbarNote(text, tone = '') {
  const node = $('#toolbar-note');
  node.textContent = text;
  node.dataset.tone = tone;
  clearTimeout(toolbarNoteTimer);
  if (text) toolbarNoteTimer = setTimeout(() => setToolbarNote(''), 5000);
}

function formatWhen(value) {
  const date = new Date(value ?? '');
  if (Number.isNaN(date.getTime())) return '未知时间';
  const pad = (num) => String(num).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function currentSnapshot() {
  const snapshot = window.__resumeScoreDebug;
  if (!snapshot?.report) return null;
  return snapshot;
}

function exportReport() {
  const snapshot = currentSnapshot();
  if (!snapshot) {
    setToolbarNote('还没有评分结果，先填一点内容再导出', 'error');
    return;
  }
  const html = buildReportHtml({ report: snapshot.report, profile: snapshot.profile });
  const filename = reportFileName(snapshot.report);
  downloadText(filename, html, 'text/html;charset=utf-8');
  setToolbarNote(`已导出 ${filename}（用浏览器打开后可打印成 PDF）`, 'ok');
}

function saveArchive() {
  const snapshot = currentSnapshot();
  if (!snapshot) {
    setToolbarNote('还没有评分结果，先填一点内容再存档', 'error');
    return;
  }
  const archive = toArchive({ profile: snapshot.profile, report: snapshot.report });
  const filename = archiveFileName(archive);
  downloadText(filename, JSON.stringify(archive, null, 2), 'application/json;charset=utf-8');
  setToolbarNote(`已保存 ${filename}：以后载入它就能对比进步`, 'ok');
}

async function loadArchiveFile(file) {
  if (!file) return;
  if (file.size > MAX_ARCHIVE_BYTES) {
    setToolbarNote('存档文件太大（上限 2 MB），可能选错了文件', 'error');
    return;
  }
  let text = '';
  try {
    text = await file.text();
  } catch (error) {
    setToolbarNote(`读不出文件：${error instanceof Error ? error.message : String(error)}`, 'error');
    return;
  }

  const parsed = parseArchive(text);
  if (!parsed.ok) {
    setToolbarNote(`载入失败：${parsed.error}`, 'error');
    return;
  }

  baseline = parsed.archive;
  const total = baseline.scores?.displayTotal;
  setToolbarNote(
    `已载入 ${formatWhen(baseline.savedAt)} 的存档${total === undefined ? '' : `（当时 ${total} 分）`}`,
    parsed.warnings.length > 0 ? 'warn' : 'ok',
  );
  renderCompare(currentSnapshot()?.report ?? null);
}

/** 把存档里的简历写回表单（用于「接着上次那版改」） */
function applyArchiveProfile(profile) {
  state = stateFromProfile(profile);
  // 存档里带了层级就按存档算；没带就沿用自动识别
  tierAuto = !state.schoolTier;
  renderStructure();
  syncTierFromSchool();
  renderSchoolHint();
  renderScoreNow();
}

function renderCompare(report) {
  const section = $('#p-compare');
  if (!baseline) {
    section.hidden = true;
    return;
  }
  section.hidden = false;

  const saved = baseline.scores ?? null;
  const meta = $('#p-compare-meta');
  const bits = [`存档 ${formatWhen(baseline.savedAt)}`];
  if (baseline.ruleVersion) bits.push(`规则 ${baseline.ruleVersion}`);
  if (saved?.displayTotal !== undefined) bits.push(`当时总分 ${saved.displayTotal}`);
  meta.textContent = bits.join(' · ');

  const totalNode = $('#p-compare-total');
  const dimsNode = $('#p-compare-dims');

  if (!saved?.dimensions || !Number.isFinite(Number(saved.total))) {
    totalNode.textContent = '这份存档没有分数快照，只能恢复表单，无法对比。';
    totalNode.dataset.trend = 'flat';
    dimsNode.replaceChildren();
    return;
  }

  const diff = diffReports({ total: saved.total, dimensions: saved.dimensions }, report ?? { dimensions: [] });
  const delta = diff.total.delta;
  if (report) {
    totalNode.textContent = `总分 ${diff.total.from.toFixed(1)} → ${diff.total.to.toFixed(1)}（${signed(delta)}）`;
    totalNode.dataset.trend = trendOf(delta);
  } else {
    totalNode.textContent = `存档总分 ${diff.total.from.toFixed(1)}`;
    totalNode.dataset.trend = 'flat';
  }

  dimsNode.replaceChildren(
    ...diff.dimensions.map((row) => {
      const trend = trendOf(row.delta);
      const text_ =
        row.from === null
          ? `${row.to.toFixed(1)}（存档里没有这一维）`
          : `${row.from.toFixed(1)} → ${row.to.toFixed(1)}（${signed(row.delta)}）`;
      return el('li', {}, [el('span', { text: row.label }), el('b', { 'data-trend': trend, text: text_ })]);
    }),
  );
}

function signed(value) {
  if (value === null || !Number.isFinite(value)) return '—';
  if (Math.abs(value) < 0.05) return '持平';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}`;
}

function trendOf(delta) {
  if (delta === null || !Number.isFinite(delta) || Math.abs(delta) < 0.05) return 'flat';
  return delta > 0 ? 'up' : 'down';
}

/**
 * 存档 profile → 页面 state（toProfile 的逆向）。
 * 只认白名单字段，脏数据当空处理，绝不直接塞进 DOM。
 */
function stateFromProfile(profile) {
  const next = freshState();
  const text = (value) => (value === undefined || value === null ? '' : String(value));
  const edu = profile?.education ?? {};

  next.school = text(edu.school);
  next.schoolTier = text(edu.schoolTier);
  next.degree = text(edu.degree);
  next.studyMode = text(edu.studyMode) || 'fullTime';
  next.qsRank = text(edu.qsRank);
  next.major = text(edu.major);
  next.gpa = text(edu.gpa);
  next.gpaScale = text(edu.gpaScale);
  next.rankPct = text(edu.rankPct);
  next.minor = Array.isArray(edu.minor) ? edu.minor.join('、') : '';
  next.relatedCourses = Array.isArray(edu.relatedCourses) ? edu.relatedCourses.join(', ') : '';
  next.targetRole = text(profile?.targetRole);

  if (Array.isArray(profile?.experiences)) {
    if (profile.experiences.length === 0) {
      next.absent.internship = true;
      next.absent.campus = true;
    }
    next.entries = profile.experiences.map((item) => {
      const entry = blankEntry(item?.kind === 'campus' ? 'campus' : 'internship');
      entry.company = text(item?.company);
      entry.role = text(item?.role);
      entry.start = text(item?.start);
      entry.end = text(item?.end);
      entry.months = text(item?.months);
      entry.relevance = text(item?.relevance) || 'medium';
      entry.bullets = Array.isArray(item?.bullets) ? item.bullets.join('\n') : '';
      return entry;
    });
  }

  if (Array.isArray(profile?.skills)) {
    if (profile.skills.length === 0) next.absent.skills = true;
    next.skills = profile.skills.map((item) => ({
      name: text(item?.name),
      evidence: ['used', 'certified', 'listed'].includes(item?.evidence) ? item.evidence : 'listed',
    }));
  }

  if (Array.isArray(profile?.certificates)) {
    next.certificates = profile.certificates.map((item) => {
      const cert = blankCert();
      cert.name = text(item?.name);
      cert.level = text(item?.level);
      return cert;
    });
  }

  if (Array.isArray(profile?.projects)) {
    if (profile.projects.length === 0) next.absent.projects = true;
    next.projects = profile.projects.map((item) => {
      const project = blankProject();
      project.name = text(item?.name);
      project.role = text(item?.role);
      project.stack = Array.isArray(item?.stack) ? item.stack.join('、') : '';
      project.metrics = Array.isArray(item?.metrics) ? item.metrics.join('\n') : '';
      project.links = Array.isArray(item?.links) ? item.links.join('、') : '';
      project.awards = Array.isArray(item?.awards) ? item.awards.join('、') : '';
      project.teamSize = text(item?.teamSize);
      project.isOnline = item?.isOnline === true;
      return project;
    });
  }

  return next;
}

function bindToolbar() {
  const archiveInput = $('#f-archive');

  $('#btn-report').addEventListener('click', exportReport);
  $('#btn-save-archive').addEventListener('click', saveArchive);
  $('#btn-load-archive').addEventListener('click', () => archiveInput.click());
  archiveInput.addEventListener('change', () => {
    void loadArchiveFile(archiveInput.files?.[0] ?? null);
    archiveInput.value = '';
  });

  $('#btn-clear-compare').addEventListener('click', () => {
    baseline = null;
    renderCompare(currentSnapshot()?.report ?? null);
    setToolbarNote('已清除对比');
  });

  $('#btn-use-baseline').addEventListener('click', () => {
    if (!baseline) return;
    applyArchiveProfile(baseline.profile);
    setToolbarNote('已用存档覆盖表单（对比仍然保留）', 'ok');
  });
}

/* ============================ 启动 ============================ */

function main() {
  fillDatalists();
  fillSelects();
  bindStaticForm();
  bindImport();
  bindToolbar();
  renderStructure();
  syncTierFromSchool();
  renderSchoolHint();
  renderScoreNow();
  if (window.__resumeScoreDebug?.report) {
    $('#rule-version').textContent = `规则版本 ${window.__resumeScoreDebug.report.meta.ruleVersion}`;
  }
}

main();
