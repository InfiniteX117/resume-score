import { CATEGORY_DEFAULT_ROLE, MAJOR_RULES } from '../../data/major-map.js';
import { normalizeText } from './text.js';
export function resolveMajorCategory(major) {
    const input = normalizeText(major ?? '');
    if (!input) return null;
    for (const rule of MAJOR_RULES){
        if (rule.keywords.some((k)=>input.includes(normalizeText(k)))) return rule.category;
    }
    return null;
}
export function describeMajorCategory(category) {
    return MAJOR_RULES.find((r)=>r.category === category)?.label ?? category;
}
export function resolveTargetRole(profile) {
    if (profile.targetRole) return {
        role: profile.targetRole,
        inferred: false
    };
    const category = resolveMajorCategory(profile.education?.major);
    if (!category) {
        return {
            role: null,
            inferred: true,
            reason: '未指定目标方向，且专业无法识别，相关子项按中性分计'
        };
    }
    const role = CATEGORY_DEFAULT_ROLE[category];
    if (!role) {
        return {
            role: null,
            inferred: true,
            reason: `专业「${profile.education?.major}」没有对应的默认方向，相关子项按中性分计`
        };
    }
    return {
        role,
        inferred: true,
        reason: `未指定目标方向，按专业「${profile.education?.major}」推断为「${role}」`
    };
}
