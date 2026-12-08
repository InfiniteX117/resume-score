/**
 * 简历评分内核入口。
 *
 * 评分是纯函数：同一个 ResumeProfile 永远得到同一个分数，不依赖时间、网络、模型。
 * 这里只做「聚合 + 报告装配」，任何评分规则都必须落在五个维度模块里。
 */

import {
  DIMENSION_LABELS,
  RULE_VERSION,
  WEIGHTS,
  gradeOf,
  roundTo,
  weightedScore,
} from './config.ts';
import { scoreEducation } from './education.ts';
import { scoreExperience } from './experience.ts';
import { scoreMajor } from './major.ts';
import { scoreProjects } from './projects.ts';
import { resolveTargetRole } from './role.ts';
import { scoreSkills } from './skills.ts';
import { buildSuggestions } from './suggestions.ts';
import type { DimensionKey, DimensionResult, ResumeProfile, ScoreReport } from './types.ts';

export interface ScoreOptions {
  /** 固定时间戳，便于测试与快照 */
  now?: Date;
}

/** 权重自检：Σ 权重必须 = 100，否则总分不再是 0-100 口径 */
export function verifyWeights(): { ok: boolean; sum: number } {
  const sum = Object.values(WEIGHTS).reduce((s, w) => s + w, 0);
  return { ok: sum === 100, sum };
}

const DIMENSION_ORDER: DimensionKey[] = ['education', 'experience', 'skills', 'projects', 'major'];

export function scoreResume(profile: ResumeProfile, options: ScoreOptions = {}): ScoreReport {
  const check = verifyWeights();
  if (!check.ok) {
    throw new Error(`维度权重之和必须为 100，当前为 ${check.sum}`);
  }

  const education = scoreEducation(profile.education ?? {});
  const experience = scoreExperience(profile.experiences);
  const skills = scoreSkills(profile);
  const projects = scoreProjects(profile.projects);
  const major = scoreMajor(profile);

  const byKey: Record<DimensionKey, DimensionResult> = {
    education,
    experience,
    skills,
    projects,
    major,
  };
  const dimensions = DIMENSION_ORDER.map((key) => byKey[key]);

  const total = roundTo(
    dimensions.reduce((sum, dim) => sum + weightedScore(dim.score, WEIGHTS[dim.key]), 0),
    1,
  );
  const displayTotal = Math.round(total);
  const resolved = resolveTargetRole(profile);

  const warnings: string[] = [];
  if (resolved.inferred && resolved.role) {
    warnings.push(`目标方向未指定，已按专业推断为「${resolved.role}」；方向会影响技能覆盖度与专业对口度，建议手动选择`);
  }
  const missing = dimensions.filter((d) => d.status === 'missing');
  const absent = dimensions.filter((d) => d.status === 'absent');
  if (missing.length > 0) {
    warnings.push(
      `以下维度按缺失中性分 60 计（不代表真实水平）：${missing.map((d) => DIMENSION_LABELS[d.key]).join('、')}`,
    );
  }
  if (absent.length > 0) {
    warnings.push(`以下模块确认没有内容，按底分计：${absent.map((d) => `${DIMENSION_LABELS[d.key]}(${d.score})`).join('、')}`);
  }

  return {
    total,
    displayTotal,
    grade: gradeOf(total),
    dimensions,
    suggestions: buildSuggestions(dimensions),
    warnings,
    meta: {
      ruleVersion: RULE_VERSION,
      scoredAt: (options.now ?? new Date()).toISOString(),
      targetRole: resolved.role,
      roleInferred: resolved.inferred,
    },
  };
}

export { parseYearMonth, monthsBetween, normalizeText, containsAny } from './text.ts';
export * from './types.ts';
export * from './config.ts';
export { lookupSchool } from './education.ts';
export { resolveMajorCategory, resolveTargetRole } from './role.ts';
