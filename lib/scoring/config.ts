/**
 * 评分内核 - 全局配置
 *
 * 这里的每个数字都对应「评分标准」。改这里的值等于改标准，必须同步 RULE_VERSION
 * 与 data/golden-cases.json，否则黄金用例会失败（这是刻意的）。
 */

import type { DimensionKey, GradeBand, SchoolTier, TargetRole } from './types.ts';

export const RULE_VERSION = '1.0.0';

/** 维度权重，合计 100 */
export const WEIGHTS: Record<DimensionKey, number> = {
  education: 25,
  experience: 25,
  skills: 25,
  projects: 15,
  major: 10,
};

export const DIMENSION_LABELS: Record<DimensionKey, string> = {
  education: '学历',
  experience: '经验',
  skills: '技能',
  projects: '项目',
  major: '专业',
};

/** 院校层级 → 规范分值 */
export const TIER_SCORE: Record<SchoolTier, number> = {
  c9: 100,
  project985: 92,
  project211: 85,
  doubleFirstClass: 77,
  ben1: 71,
  ben2: 62,
  minban: 53,
  vocational: 53,
  overseas: 60,
};

export const TIER_LABEL: Record<SchoolTier, string> = {
  c9: 'C9',
  project985: '985',
  project211: '211',
  doubleFirstClass: '双一流',
  ben1: '一本公办',
  ben2: '二本公办',
  minban: '民办',
  vocational: '专科（规范未覆盖，按 53 分计）',
  overseas: '海外院校（按 QS 分档）',
};

/** 海外院校 QS 分档 */
export const OVERSEAS_QS_BANDS: ReadonlyArray<{ maxRank: number; score: number; label: string }> = [
  { maxRank: 100, score: 92, label: 'QS 前 100' },
  { maxRank: 300, score: 85, label: 'QS 101-300' },
  { maxRank: 500, score: 77, label: 'QS 301-500' },
  { maxRank: Number.POSITIVE_INFINITY, score: 71, label: 'QS 500 以外' },
];

/**
 * 缺失（抽取失败 / 未提供）时的中性分。
 * 规范对学校的规定是「缺失按 60 计并记录原因」，其余维度沿用同一口径，
 * 但「确认没有」走下面的 ABSENT_FLOOR，两者不同。
 */
export const MISSING_SCORE = 60;

/** 确认没有该模块时的维度底分 */
export const ABSENT_FLOOR: Partial<Record<DimensionKey, number>> = {
  experience: 15,
  projects: 10,
  skills: 20,
};

/** 等级带 */
export const GRADE_BANDS: ReadonlyArray<{ min: number; band: GradeBand; label: string }> = [
  { min: 90, band: 'A', label: '优秀' },
  { min: 80, band: 'B', label: '良好' },
  { min: 70, band: 'C', label: '中等' },
  { min: 60, band: 'D', label: '及格' },
  { min: 0, band: 'E', label: '待提升' },
];

export const ROLE_LABEL: Record<TargetRole, string> = {
  back_end: '后端开发',
  front_end: '前端开发',
  algorithm: '算法',
  data: '数据分析',
  test: '测试',
  product: '产品',
  operation: '运营',
  finance: '金融',
  hardware: '硬件 / 嵌入式',
};

export function clamp(value: number, min = 0, max = 100): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** 保留 n 位小数（四舍五入，避免浮点尾巴） */
export function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function gradeOf(total: number): { band: GradeBand; label: string } {
  const hit = GRADE_BANDS.find((b) => total >= b.min) ?? GRADE_BANDS[GRADE_BANDS.length - 1];
  return { band: hit.band, label: hit.label };
}

export function weightedScore(score: number, weight: number): number {
  return roundTo((score * weight) / 100, 2);
}
