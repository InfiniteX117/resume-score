/**
 * 目标方向 & 专业大类解析（技能覆盖度、专业对口度都依赖它）。
 *
 * 一致性约定：这里解析出的 role 会写进报告 meta.targetRole / roleInferred，
 * 页面必须显示「按专业推断」还是「用户指定」，不能悄悄替换用户的选择。
 */

import { CATEGORY_DEFAULT_ROLE, MAJOR_RULES, type MajorCategory } from '../../data/major-map.ts';
import type { ResumeProfile, TargetRole } from './types.ts';
import { normalizeText } from './text.ts';

/** 专业名 → 专业大类；匹配不到返回 null（走「缺失」口径） */
export function resolveMajorCategory(major?: string): MajorCategory | null {
  const input = normalizeText(major ?? '');
  if (!input) return null;
  for (const rule of MAJOR_RULES) {
    if (rule.keywords.some((k) => input.includes(normalizeText(k)))) return rule.category;
  }
  return null;
}

export function describeMajorCategory(category: MajorCategory): string {
  return MAJOR_RULES.find((r) => r.category === category)?.label ?? category;
}

export interface ResolvedRole {
  role: TargetRole | null;
  inferred: boolean;
  reason?: string;
}

/** 用户选了就用用户的；没选就按专业推断，并标注「推断」 */
export function resolveTargetRole(profile: ResumeProfile): ResolvedRole {
  if (profile.targetRole) return { role: profile.targetRole, inferred: false };
  const category = resolveMajorCategory(profile.education?.major);
  if (!category) {
    return { role: null, inferred: true, reason: '未指定目标方向，且专业无法识别，相关子项按中性分计' };
  }
  const role = CATEGORY_DEFAULT_ROLE[category];
  if (!role) {
    return { role: null, inferred: true, reason: `专业「${profile.education?.major}」没有对应的默认方向，相关子项按中性分计` };
  }
  return {
    role,
    inferred: true,
    reason: `未指定目标方向，按专业「${profile.education?.major}」推断为「${role}」`,
  };
}
