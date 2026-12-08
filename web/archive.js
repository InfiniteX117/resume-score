/**
 * 存档与对比：把「一份简历 + 它的评分」存成可下载的 JSON 文件，之后再载回来对比。
 *
 * 为什么不是服务端历史：这个工具的约定是「不保存，刷新即清空」——
 * 简历属于个人隐私，服务端落盘就得考虑加密、清理、备份。所以存档做成
 * 用户自己保管的文件：想看进步就把旧存档拖回来对比，不需要任何数据库。
 *
 * 纯函数模块，不碰 DOM，Node 里可直接 import 测试。
 */

export const ARCHIVE_SCHEMA = 'resume-score-archive/1';

/** 允许出现在 profile 里的键（多余键直接丢弃，避免存档被手工改坏后污染评分器）。 */
const PROFILE_KEYS = ['education', 'experiences', 'projects', 'skills', 'certificates', 'targetRole'];

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 生成存档对象。
 * @param {{ profile: object, report: object, when?: Date }} input
 */
export function toArchive({ profile, report, when = new Date() }) {
  const scores = {
    total: report.total,
    displayTotal: report.displayTotal,
    grade: report.grade,
    dimensions: report.dimensions.map((dim) => ({
      key: dim.key,
      label: dim.label,
      score: dim.score,
      weight: dim.weight,
      weighted: dim.weighted,
      status: dim.status,
    })),
  };

  return {
    schema: ARCHIVE_SCHEMA,
    savedAt: new Date(when).toISOString(),
    ruleVersion: report.meta?.ruleVersion ?? null,
    targetRole: profile?.targetRole ?? null,
    profile,
    scores,
  };
}

/**
 * 解析存档文本。永远返回 { ok } 而不是抛异常——调用方要把它渲染成一行提示。
 * @param {string} text
 * @returns {{ ok: true, archive: object, warnings: string[] } | { ok: false, error: string }}
 */
export function parseArchive(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    return { ok: false, error: '存档文件是空的' };
  }

  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: '这不是一个 JSON 文件，或者文件已经损坏' };
  }

  if (!isPlainObject(raw)) return { ok: false, error: '存档格式不对：顶层应该是一个对象' };
  if (typeof raw.schema !== 'string' || !raw.schema.startsWith('resume-score-archive/')) {
    return { ok: false, error: '这不是本工具的存档文件（缺少 resume-score-archive 标记）' };
  }

  const profile = raw.profile;
  if (!isPlainObject(profile)) return { ok: false, error: '存档里没有简历内容' };
  if (!isPlainObject(profile.education)) {
    return { ok: false, error: '存档里的学历信息格式不对' };
  }

  const cleaned = {};
  for (const key of PROFILE_KEYS) {
    if (!(key in profile)) continue;
    const value = profile[key];
    if (key === 'education') {
      cleaned.education = value;
    } else if (key === 'targetRole') {
      if (typeof value === 'string') cleaned.targetRole = value;
    } else if (Array.isArray(value)) {
      cleaned[key] = value;
    } else if (value !== undefined) {
      return { ok: false, error: `存档里的 ${key} 应该是数组` };
    }
  }

  const warnings = [];
  if (raw.schema !== ARCHIVE_SCHEMA) {
    warnings.push(`存档格式版本是 ${raw.schema}，当前版本是 ${ARCHIVE_SCHEMA}：按当前格式尽力读取`);
  }
  if (!isPlainObject(raw.scores)) {
    warnings.push('存档里没有分数快照，对比时会用当前规则重新计算旧简历');
  }

  return {
    ok: true,
    warnings,
    archive: {
      schema: raw.schema,
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : null,
      ruleVersion: typeof raw.ruleVersion === 'string' ? raw.ruleVersion : null,
      targetRole: typeof raw.targetRole === 'string' ? raw.targetRole : null,
      profile: cleaned,
      scores: isPlainObject(raw.scores) ? raw.scores : null,
    },
  };
}

/**
 * 对比两份结果：base 是旧存档的快照分，current 是现在的评分报告。
 * @returns {{ total: { from: number, to: number, delta: number }, dimensions: Array<{ key, label, from, to, delta }> }}
 */
export function diffReports(base, current) {
  const baseDims = new Map();
  for (const dim of base?.dimensions ?? []) {
    if (dim && typeof dim.key === 'string') baseDims.set(dim.key, dim);
  }

  const dimensions = (current?.dimensions ?? []).map((dim) => {
    const old = baseDims.get(dim.key);
    const from = old && Number.isFinite(Number(old.score)) ? round1(Number(old.score)) : null;
    return {
      key: dim.key,
      label: dim.label,
      from,
      to: round1(dim.score),
      delta: from === null ? null : round1(dim.score - from),
    };
  });

  const fromTotal = Number.isFinite(Number(base?.total)) ? round1(Number(base.total)) : null;
  const toTotal = current ? round1(current.total) : null;

  return {
    total: {
      from: fromTotal,
      to: toTotal,
      delta: fromTotal === null || toTotal === null ? null : round1(toTotal - fromTotal),
    },
    dimensions,
  };
}

function round1(value) {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

/** 存档文件名：简历存档-20261208-1830-82分.json */
export function archiveFileName(archive) {
  const when = new Date(archive?.savedAt ?? Date.now());
  const pad = (num) => String(num).padStart(2, '0');
  const stamp = Number.isNaN(when.getTime())
    ? 'archive'
    : `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}-${pad(when.getHours())}${pad(when.getMinutes())}`;
  const total = archive?.scores?.displayTotal ?? '';
  return `简历存档-${stamp}${total === '' ? '' : `-${total}分`}.json`;
}
