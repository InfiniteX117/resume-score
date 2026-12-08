import { SCHOOLS } from '../../data/schools.js';
import { MISSING_SCORE, OVERSEAS_QS_BANDS, TIER_LABEL, TIER_SCORE, WEIGHTS, weightedScore } from './config.js';
import { normalizeText } from './text.js';
const CAMPUS_SUFFIXES = [
    '校区',
    '分校',
    '医学部',
    '研究生院',
    '深圳',
    '苏州',
    '无锡',
    '威海',
    '秦皇岛',
    '珠海',
    '盘锦',
    '青岛',
    '常州',
    '宣城'
];
function looksIndependent(rest) {
    return rest.includes('独立学院') || rest.endsWith('学院') || rest.includes('康达') || rest.includes('文正');
}
let cachedCandidates = null;
let cachedExact = null;
function buildCandidates() {
    if (cachedCandidates) return cachedCandidates;
    const list = [];
    const exact = new Map();
    for (const record of SCHOOLS){
        for (const raw of [
            record.name,
            ...record.aliases ?? []
        ]){
            const entry = {
                record,
                name: normalizeText(raw)
            };
            list.push(entry);
            if (!exact.has(entry.name)) exact.set(entry.name, entry);
        }
    }
    cachedCandidates = list;
    cachedExact = exact;
    return list;
}
export function lookupSchool(raw) {
    const input = normalizeText(raw ?? '');
    if (!input) return {
        tier: null,
        matched: null,
        reason: '未填写院校'
    };
    buildCandidates();
    const exact = cachedExact?.get(input);
    if (exact) {
        return {
            tier: exact.record.tier,
            matched: exact.record.name,
            note: exact.record.note,
            approximate: exact.record.approximate === true
        };
    }
    const list = buildCandidates();
    const prefixed = list.filter((c)=>input.startsWith(c.name) && input.length > c.name.length && CAMPUS_SUFFIXES.some((s)=>normalizeText(input.slice(c.name.length)).startsWith(normalizeText(s)))).sort((a, b)=>b.name.length - a.name.length)[0];
    if (prefixed) {
        return {
            tier: prefixed.record.tier,
            matched: prefixed.record.name,
            note: `按主体校「${prefixed.record.name}」定级${prefixed.record.note ? `；${prefixed.record.note}` : ''}`,
            approximate: prefixed.record.approximate === true
        };
    }
    const contained = list.filter((c)=>c.name.length >= 4 && input.includes(c.name)).sort((a, b)=>b.name.length - a.name.length)[0];
    if (contained) {
        const rest = input.split(contained.name).join('');
        if (looksIndependent(rest)) {
            return {
                tier: null,
                matched: null,
                reason: `院校名疑似独立学院/二级学院（「${raw}」），定级与主体校不同，请手动选择层级`
            };
        }
        return {
            tier: contained.record.tier,
            matched: contained.record.name,
            note: `由「${raw}」识别为「${contained.record.name}」`,
            approximate: contained.record.approximate === true
        };
    }
    return {
        tier: null,
        matched: null,
        reason: `院校库未收录「${raw}」，请手动选择层级`
    };
}
export function scoreEducation(edu) {
    const weight = WEIGHTS.education;
    const missingReasons = [];
    const evidence = [];
    let tier = edu.schoolTier ?? null;
    let matchedName = edu.school ?? '';
    let tierNote;
    let approximate = false;
    if (tier && edu.school) {
        const known = lookupSchool(edu.school);
        if (known.matched) matchedName = known.matched;
        tierNote = known.note;
        approximate = known.approximate === true;
    }
    if (!tier) {
        const lookup = lookupSchool(edu.school);
        tier = lookup.tier;
        if (lookup.matched) matchedName = lookup.matched;
        tierNote = lookup.note;
        approximate = lookup.approximate === true;
        if (!tier) {
            missingReasons.push(lookup.reason ?? '未识别到院校层级');
        }
    }
    if (!tier && edu.degree === '专科') {
        tier = 'vocational';
    }
    let score = MISSING_SCORE;
    let tierLabel = '未识别';
    if (tier) {
        tierLabel = TIER_LABEL[tier];
        if (tier === 'overseas') {
            const qs = edu.qsRank;
            if (typeof qs === 'number' && Number.isFinite(qs) && qs > 0) {
                const band = OVERSEAS_QS_BANDS.find((b)=>qs <= b.maxRank) ?? OVERSEAS_QS_BANDS[OVERSEAS_QS_BANDS.length - 1];
                score = band?.score ?? TIER_SCORE.overseas;
                tierLabel = `海外院校（${band?.label ?? 'QS 未知'}）`;
            } else {
                score = TIER_SCORE.overseas;
                missingReasons.push('海外院校缺少 QS 排名，暂按 QS 500 以外（71 分）计，可在表单补充排名');
            }
        } else if (tier === 'vocational') {
            score = TIER_SCORE.vocational;
            missingReasons.push('专科不在原规范七档内，暂按「民办」档 53 分计');
        } else {
            score = TIER_SCORE[tier];
        }
        evidence.push(`院校：${matchedName || '（未填写名称）'} → ${tierLabel} = ${score} 分`);
        if (approximate) {
            evidence.push('这个档次是按校名推算的近似值（一本/二本没有官方名单），可按实际批次手动选择层级');
        }
    } else {
        evidence.push(`院校：${matchedName || '（未填写）'} → 未识别，按缺失处理 60 分`);
    }
    if (tierNote) evidence.push(tierNote);
    if (edu.degree) evidence.push(`学历层次：${edu.degree}（不参与本维度计分）`);
    if (edu.studyMode && edu.studyMode !== 'fullTime') {
        evidence.push('培养方式：非普通全日制（按规范不额外加减分）');
    }
    const status = tier ? 'scored' : 'missing';
    return {
        key: 'education',
        label: '学历',
        score,
        weight,
        weighted: weightedScore(score, weight),
        status,
        subScores: [
            {
                key: 'school',
                label: '院校层级',
                score,
                weight: 100,
                reason: tierLabel
            }
        ],
        evidence,
        deductions: [],
        missingReasons,
        detail: {
            school: matchedName || null,
            tier,
            tierLabel,
            degree: edu.degree ?? null,
            approximate
        }
    };
}
