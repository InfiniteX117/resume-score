import { ABSENT_FLOOR, MISSING_SCORE, WEIGHTS, clamp, roundTo, weightedScore } from './config.js';
import { containsAny, hasQuantifiedText, monthsBetween } from './text.js';
const RELEVANCE_COEF = {
    high: 1,
    medium: 0.7,
    low: 0.4
};
const LEADERSHIP_WORDS = [
    '负责人',
    '主席',
    '部长',
    '队长',
    '组长',
    '社长',
    'lead',
    'president',
    'head',
    'founder'
];
export function scoreExperience(experiences) {
    const weight = WEIGHTS.experience;
    const base = {
        key: 'experience',
        label: '经验',
        weight
    };
    if (experiences === undefined) {
        return {
            ...base,
            score: MISSING_SCORE,
            weighted: weightedScore(MISSING_SCORE, weight),
            status: 'missing',
            subScores: [],
            evidence: [],
            deductions: [],
            missingReasons: [
                '未抽取到实习/校园经历信息，按中性分 60 计（可手动补充后重算）'
            ]
        };
    }
    if (experiences.length === 0) {
        return {
            ...base,
            score: ABSENT_FLOOR.experience ?? 0,
            weighted: weightedScore(ABSENT_FLOOR.experience ?? 0, weight),
            status: 'absent',
            subScores: [],
            evidence: [
                '简历中确认没有实习或校园经历'
            ],
            deductions: [],
            missingReasons: []
        };
    }
    const evidence = [];
    const deductions = [];
    const missingReasons = [];
    const internship = experiences.filter((e)=>(e.kind ?? 'internship') !== 'campus');
    const campus = experiences.filter((e)=>e.kind === 'campus');
    let e1Raw = 0;
    for (const e of internship){
        let months = e.months ?? null;
        if (months === null || !Number.isFinite(months) || months <= 0) {
            const guessed = monthsBetween(e.start, e.end);
            if (guessed !== null) {
                months = guessed;
            } else {
                months = 3;
                evidence.push(`「${e.company ?? e.role}」未注明起止时间，按 3 个月估算`);
            }
        }
        const relevance = e.relevance ?? 'medium';
        const coef = RELEVANCE_COEF[relevance];
        const points = Math.min(months, 12) * coef * 8;
        e1Raw += points;
        evidence.push(`${e.company ?? '（公司未填）'}·${e.role}：${months} 个月 × 相关性${relevance === 'high' ? '高' : relevance === 'medium' ? '中' : '低'} → ${roundTo(points, 1)} 分`);
    }
    const e1 = clamp(e1Raw);
    if (e1Raw > 100) {
        deductions.push('多段实习累计超过 100 分上限，按 100 计（不重复叠加）');
    }
    let e2Raw = 0;
    for (const e of campus){
        const months = e.months ?? monthsBetween(e.start, e.end) ?? 3;
        const leadership = containsAny(`${e.role} ${(e.bullets ?? []).join(' ')}`, LEADERSHIP_WORDS);
        const itemScore = clamp(15 + Math.min(months, 12) * 4 + (leadership ? 15 : 0), 0, 40);
        e2Raw += itemScore;
        evidence.push(`校园经历「${e.role}」${months} 个月${leadership ? '·担任负责人' : ''} → ${roundTo(itemScore, 1)} 分（单项上限 40）`);
    }
    const e2 = clamp(e2Raw);
    if (campus.length === 0) {
        missingReasons.push('没有校园实践（社团/学生会/志愿/助研）记录，本子项 0 分');
    }
    const quantified = hasQuantifiedText(experiences.flatMap((e)=>e.bullets ?? []));
    const multi = experiences.length >= 2;
    const leadershipAny = experiences.some((e)=>containsAny(`${e.role} ${(e.bullets ?? []).join(' ')}`, LEADERSHIP_WORDS));
    const timeVerifiable = experiences.some((e)=>Boolean(e.start && e.end));
    let e3 = 40;
    if (quantified) e3 += 15;
    if (multi) e3 += 15;
    if (leadershipAny) e3 += 15;
    if (timeVerifiable) e3 += 15;
    evidence.push(`成长轨迹：基础 40 + 量化成果${quantified ? '15' : '0'} + 多段经历${multi ? '15' : '0'} + 负责角色${leadershipAny ? '15' : '0'} + 起止时间可核${timeVerifiable ? '15' : '0'} = ${e3}`);
    const score = roundTo(0.55 * e1 + 0.25 * e2 + 0.2 * e3, 1);
    const spans = experiences.map((e)=>({
            label: e.company ?? e.role,
            months: e.months ?? monthsBetween(e.start, e.end)
        })).filter((s)=>typeof s.months === 'number');
    if (spans.length >= 2 && spans.some((s)=>(s.months ?? 0) > 12)) {
        deductions.push('存在超过 12 个月的经历，已按 12 个月封顶计算');
    }
    return {
        key: 'experience',
        label: '经验',
        score,
        weight,
        weighted: weightedScore(score, weight),
        status: 'scored',
        subScores: [
            {
                key: 'e1',
                label: '相关实习/工作',
                score: roundTo(e1, 1),
                weight: 55,
                reason: `${internship.length} 段`
            },
            {
                key: 'e2',
                label: '校园实践',
                score: roundTo(e2, 1),
                weight: 25,
                reason: `${campus.length} 项`
            },
            {
                key: 'e3',
                label: '成长轨迹',
                score: e3,
                weight: 20,
                reason: '量化/连续性/角色'
            }
        ],
        evidence,
        deductions,
        missingReasons,
        detail: {
            internshipCount: internship.length,
            campusCount: campus.length,
            e1: roundTo(e1, 1),
            e2: roundTo(e2, 1),
            e3
        }
    };
}
