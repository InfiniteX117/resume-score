import { CERT_RULES, ROLE_REQUIREMENTS, SKILLS } from '../../data/role-requirements.js';
import { ABSENT_FLOOR, MISSING_SCORE, ROLE_LABEL, WEIGHTS, clamp, roundTo, weightedScore } from './config.js';
import { resolveTargetRole } from './role.js';
import { normalizeText } from './text.js';
const EVIDENCE_SCORE = {
    used: 100,
    certified: 85,
    listed: 40
};
function matchSkill(raw) {
    const input = normalizeText(raw);
    if (!input) return null;
    const exact = SKILLS.find((s)=>[
            s.name,
            ...s.aliases
        ].some((a)=>normalizeText(a) === input));
    if (exact) return exact;
    const contained = SKILLS.filter((s)=>[
            s.name,
            ...s.aliases
        ].some((a)=>input.includes(normalizeText(a))));
    return contained.sort((a, b)=>b.name.length - a.name.length)[0] ?? null;
}
export function scoreSkills(profile) {
    const weight = WEIGHTS.skills;
    const base = {
        key: 'skills',
        label: '技能',
        weight
    };
    const skills = profile.skills;
    if (skills === undefined) {
        return {
            ...base,
            score: MISSING_SCORE,
            weighted: weightedScore(MISSING_SCORE, weight),
            status: 'missing',
            subScores: [],
            evidence: [],
            deductions: [],
            missingReasons: [
                '未抽取到技能信息，按中性分 60 计（可手动补充后重算）'
            ]
        };
    }
    if (skills.length === 0) {
        return {
            ...base,
            score: ABSENT_FLOOR.skills ?? 0,
            weighted: weightedScore(ABSENT_FLOOR.skills ?? 0, weight),
            status: 'absent',
            subScores: [],
            evidence: [
                '简历中确认没有技能栏位'
            ],
            deductions: [],
            missingReasons: []
        };
    }
    const evidence = [];
    const deductions = [];
    const missingReasons = [];
    const resolved = resolveTargetRole(profile);
    const matchedIds = new Set();
    for (const s of skills){
        const def = matchSkill(s.name);
        if (def) matchedIds.add(def.id);
    }
    let k1 = MISSING_SCORE;
    if (!resolved.role) {
        missingReasons.push(resolved.reason ?? '未指定目标方向，覆盖度按中性分 60 计');
        evidence.push('未指定目标方向，无法计算岗位技能覆盖度');
    } else {
        const req = ROLE_REQUIREMENTS[resolved.role];
        const items = [
            ...req.must.map((id)=>({
                    id,
                    w: 2,
                    kind: '必备'
                })),
            ...req.nice.map((id)=>({
                    id,
                    w: 1,
                    kind: '加分'
                }))
        ];
        const totalWeight = items.reduce((sum, i)=>sum + i.w, 0);
        const hit = items.filter((i)=>matchedIds.has(i.id));
        const hitWeight = hit.reduce((sum, i)=>sum + i.w, 0);
        k1 = clamp(hitWeight / totalWeight * 100);
        evidence.push(`目标方向「${ROLE_LABEL[resolved.role]}」${resolved.inferred ? '（按专业推断）' : ''}：命中 ${hit.length}/${items.length} 项，加权 ${hitWeight}/${totalWeight} → ${roundTo(k1, 1)} 分`);
        const missed = items.filter((i)=>i.kind === '必备' && !matchedIds.has(i.id)).map((i)=>i.id);
        if (missed.length > 0) {
            const names = missed.map((id)=>SKILLS.find((s)=>s.id === id)?.name ?? id);
            missingReasons.push(`缺少必备技能：${names.join('、')}`);
        }
    }
    let k2 = 0;
    let listedCount = 0;
    for (const s of skills){
        const ev = s.evidence;
        const points = ev ? EVIDENCE_SCORE[ev] : 50;
        if (!ev || ev === 'listed') listedCount += 1;
        k2 += points;
        evidence.push(`${s.name}：${ev === 'used' ? '有使用场景' : ev === 'certified' ? '有证书/等级' : ev === 'listed' ? '仅罗列' : '未标注证据'} → ${points} 分`);
    }
    k2 = k2 / skills.length;
    const listedRatio = listedCount / skills.length;
    if (skills.length >= 12 && listedRatio >= 0.6) {
        k2 = k2 * 0.7;
        deductions.push(`技能堆砌：声明 ${skills.length} 项且 ${Math.round(listedRatio * 100)}% 无使用证据，证据强度 ×0.7（广而不深）`);
    }
    const certificates = profile.certificates ?? [];
    const certHits = [];
    for (const cert of certificates){
        const name = normalizeText(`${cert.name} ${cert.level ?? ''}`);
        const rule = CERT_RULES.find((r)=>r.keywords.some((k)=>name.includes(normalizeText(k))));
        if (rule) certHits.push({
            label: rule.label,
            score: rule.score
        });
    }
    certHits.sort((a, b)=>b.score - a.score);
    const best = certHits[0]?.score ?? 0;
    const extra = Math.max(0, certHits.length - 1) * 5;
    const k3 = clamp(best + extra);
    if (certHits.length > 0) {
        evidence.push(`证书：${certHits.map((c)=>`${c.label}(${c.score})`).join('、')} → ${roundTo(k3, 1)} 分`);
    } else if (certificates.length === 0) {
        missingReasons.push('没有英语等级或职业资格证书');
    } else {
        missingReasons.push('填写的证书未匹配到计分档位（如「其他证书」不计分）');
    }
    const score = roundTo(0.45 * k1 + 0.35 * k2 + 0.2 * k3, 1);
    return {
        key: 'skills',
        label: '技能',
        score,
        weight,
        weighted: weightedScore(score, weight),
        status: 'scored',
        subScores: [
            {
                key: 'k1',
                label: '岗位覆盖度',
                score: roundTo(k1, 1),
                weight: 45,
                reason: resolved.role ? ROLE_LABEL[resolved.role] : '未指定方向'
            },
            {
                key: 'k2',
                label: '证据强度',
                score: roundTo(k2, 1),
                weight: 35,
                reason: `${matchedIds.size} 项可识别`
            },
            {
                key: 'k3',
                label: '证书/语言',
                score: roundTo(k3, 1),
                weight: 20,
                reason: `${certHits.length} 项`
            }
        ],
        evidence,
        deductions,
        missingReasons,
        detail: {
            skillCount: skills.length,
            matchedCount: matchedIds.size,
            k1: roundTo(k1, 1),
            k2: roundTo(k2, 1),
            k3: roundTo(k3, 1)
        }
    };
}
