import { CERT_RULES } from '../../data/role-requirements.js';
import { CATEGORY_ROLE_MATCH, MATCH_SCORE } from '../../data/major-map.js';
import { MISSING_SCORE, ROLE_LABEL, WEIGHTS, clamp, roundTo, weightedScore } from './config.js';
import { describeMajorCategory, resolveMajorCategory, resolveTargetRole } from './role.js';
import { normalizeText } from './text.js';
function toGpa4(gpa, scale) {
    if (typeof scale === 'number' && Number.isFinite(scale) && scale > 0) return gpa / scale * 4;
    if (gpa <= 4) return gpa;
    if (gpa <= 100) return gpa / 100 * 4;
    return 4;
}
export function gpaScore(gpa4) {
    if (gpa4 >= 3.8) return 100;
    if (gpa4 >= 3.5) return 90;
    if (gpa4 >= 3.2) return 80;
    if (gpa4 >= 3.0) return 72;
    if (gpa4 >= 2.7) return 62;
    return 50;
}
export function rankScore(rankPct) {
    if (rankPct <= 5) return 100;
    if (rankPct <= 10) return 92;
    if (rankPct <= 20) return 85;
    if (rankPct <= 30) return 75;
    return 60;
}
export function scoreMajor(profile) {
    const weight = WEIGHTS.major;
    const edu = profile.education ?? {};
    const missingReasons = [];
    const evidence = [];
    const deductions = [];
    const category = resolveMajorCategory(edu.major);
    const resolved = resolveTargetRole(profile);
    let m1 = MISSING_SCORE;
    let matchLabel = '未识别专业';
    if (!category) {
        missingReasons.push(edu.major ? `无法识别专业「${edu.major}」所属大类，按中性分 60 计` : '未填写专业，按中性分 60 计');
    } else if (!resolved.role) {
        missingReasons.push('未指定目标方向，专业对口度按中性分 60 计');
        evidence.push(`专业大类：${describeMajorCategory(category)}`);
    } else {
        const level = CATEGORY_ROLE_MATCH[category][resolved.role];
        m1 = MATCH_SCORE[level];
        matchLabel = level === 'high' ? '高度对口' : level === 'medium' ? '一般对口' : level === 'low' ? '弱相关' : '基本不对口';
        evidence.push(`专业「${edu.major}」属于${describeMajorCategory(category)}，目标方向「${ROLE_LABEL[resolved.role]}」→ ${matchLabel} = ${m1} 分`);
        if (level === 'none') {
            deductions.push('专业与目标方向基本不对口，需要用辅修/课程/项目证明迁移能力（见 M3）');
        }
    }
    let m2 = MISSING_SCORE;
    const gpa = edu.gpa;
    const rank = edu.rankPct;
    const parts = [];
    if (typeof gpa === 'number' && Number.isFinite(gpa) && gpa > 0) {
        const gpa4 = toGpa4(gpa, edu.gpaScale);
        const g = gpaScore(gpa4);
        parts.push(g);
        evidence.push(`GPA ${gpa}${edu.gpaScale ? `/${edu.gpaScale}` : ''} → 折合 4.0 制 ${roundTo(gpa4, 2)} → ${g} 分`);
    }
    if (typeof rank === 'number' && Number.isFinite(rank) && rank > 0 && rank <= 100) {
        const r = rankScore(rank);
        parts.push(r);
        evidence.push(`专业排名前 ${rank}% → ${r} 分`);
    }
    if (parts.length > 0) {
        m2 = Math.max(...parts);
    } else {
        missingReasons.push('没有 GPA 或排名信息，学业表现按中性分 60 计');
    }
    let m3 = MISSING_SCORE;
    const undetermined = !category || !resolved.role;
    if (undetermined) {
        m3 = MISSING_SCORE;
        evidence.push('专业或目标方向未确定，补强子项按中性 60 计');
    } else if (m1 >= 75) {
        m3 = 60;
        evidence.push('专业对口，无需额外补强（中性 60）');
    } else {
        const minors = edu.minor ?? [];
        const courses = edu.relatedCourses ?? [];
        const certs = (profile.certificates ?? []).filter((c)=>{
            const name = normalizeText(`${c.name} ${c.level ?? ''}`);
            return CERT_RULES.some((r)=>r.keywords.some((k)=>name.includes(normalizeText(k))));
        });
        m3 = clamp(minors.length * 40 + courses.length * 10 + certs.length * 20);
        evidence.push(`跨专业补强：辅修/双学位 ${minors.length} 项(×40) + 相关课程 ${courses.length} 门(×10) + 相关证书 ${certs.length} 项(×20) → ${m3} 分`);
        if (m3 === 0) {
            missingReasons.push('跨专业且没有任何辅修、相关课程或证书补强');
        }
    }
    const score = roundTo(0.55 * m1 + 0.3 * m2 + 0.15 * m3, 1);
    return {
        key: 'major',
        label: '专业',
        score,
        weight,
        weighted: weightedScore(score, weight),
        status: category || edu.gpa || edu.rankPct ? 'scored' : 'missing',
        subScores: [
            {
                key: 'm1',
                label: '专业对口度',
                score: roundTo(m1, 1),
                weight: 55,
                reason: matchLabel
            },
            {
                key: 'm2',
                label: '学业表现',
                score: roundTo(m2, 1),
                weight: 30,
                reason: parts.length > 0 ? `取 GPA/排名较高者` : '无数据'
            },
            {
                key: 'm3',
                label: '跨专业补强',
                score: roundTo(m3, 1),
                weight: 15,
                reason: m1 >= 75 ? '无需补强' : '按辅修/课程/证书'
            }
        ],
        evidence,
        deductions,
        missingReasons,
        detail: {
            majorCategory: category,
            role: resolved.role ?? null,
            m1: roundTo(m1, 1),
            m2: roundTo(m2, 1),
            m3: roundTo(m3, 1)
        }
    };
}
