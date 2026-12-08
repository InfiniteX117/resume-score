import { DIMENSION_LABELS, RULE_VERSION, WEIGHTS, gradeOf, roundTo, weightedScore } from './config.js';
import { scoreEducation } from './education.js';
import { scoreExperience } from './experience.js';
import { scoreMajor } from './major.js';
import { scoreProjects } from './projects.js';
import { resolveTargetRole } from './role.js';
import { scoreSkills } from './skills.js';
import { buildSuggestions } from './suggestions.js';
export function verifyWeights() {
    const sum = Object.values(WEIGHTS).reduce((s, w)=>s + w, 0);
    return {
        ok: sum === 100,
        sum
    };
}
const DIMENSION_ORDER = [
    'education',
    'experience',
    'skills',
    'projects',
    'major'
];
export function scoreResume(profile, options = {}) {
    const check = verifyWeights();
    if (!check.ok) {
        throw new Error(`维度权重之和必须为 100，当前为 ${check.sum}`);
    }
    const education = scoreEducation(profile.education ?? {});
    const experience = scoreExperience(profile.experiences);
    const skills = scoreSkills(profile);
    const projects = scoreProjects(profile.projects);
    const major = scoreMajor(profile);
    const byKey = {
        education,
        experience,
        skills,
        projects,
        major
    };
    const dimensions = DIMENSION_ORDER.map((key)=>byKey[key]);
    const total = roundTo(dimensions.reduce((sum, dim)=>sum + weightedScore(dim.score, WEIGHTS[dim.key]), 0), 1);
    const displayTotal = Math.round(total);
    const resolved = resolveTargetRole(profile);
    const warnings = [];
    if (resolved.inferred && resolved.role) {
        warnings.push(`目标方向未指定，已按专业推断为「${resolved.role}」；方向会影响技能覆盖度与专业对口度，建议手动选择`);
    }
    const missing = dimensions.filter((d)=>d.status === 'missing');
    const absent = dimensions.filter((d)=>d.status === 'absent');
    if (missing.length > 0) {
        warnings.push(`以下维度按缺失中性分 60 计（不代表真实水平）：${missing.map((d)=>DIMENSION_LABELS[d.key]).join('、')}`);
    }
    if (absent.length > 0) {
        warnings.push(`以下模块确认没有内容，按底分计：${absent.map((d)=>`${DIMENSION_LABELS[d.key]}(${d.score})`).join('、')}`);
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
            roleInferred: resolved.inferred
        }
    };
}
export { parseYearMonth, monthsBetween, normalizeText, containsAny } from './text.js';
export * from './types.js';
export * from './config.js';
export { lookupSchool } from './education.js';
export { resolveMajorCategory, resolveTargetRole } from './role.js';
