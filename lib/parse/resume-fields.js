import { lookupSchool } from '../scoring/education.js';
import { monthsBetween } from '../scoring/text.js';
import { CERT_RULES, SKILLS } from '../../data/role-requirements.js';
const RANGE = /(\d{4})\s*[.\-/年]\s*(\d{1,2})\s*月?\s*[-–—~～至到]\s*(\d{4})\s*[.\-/年]\s*(\d{1,2})\s*月?/;
const URL = /https?:\/\/[^\s，,、；;）)】]+/g;
const DEGREE_WORDS = [
    {
        word: '博士',
        degree: '博士'
    },
    {
        word: '硕士',
        degree: '硕士'
    },
    {
        word: '研究生',
        degree: '硕士'
    },
    {
        word: '本科',
        degree: '本科'
    },
    {
        word: '学士',
        degree: '本科'
    },
    {
        word: '专科',
        degree: '专科'
    }
];
const SECTION_SKILL = /^(专业技能|技能|技能证书|技能特长|个人技能)/;
const SECTION_SELF = /^(自我评价|自我介绍|个人评价|关于我)/;
const SECTION_CERT = /^(证书|奖项|荣誉|获奖)/;
const PROJECT_HEADER = /^(在校期间|项目经历|项目经验|项目实践|实践经历|科研经历|主要项目)/;
const SKILL_LINE = /^(熟练|掌握|了解|精通|熟悉|能够|具备|会用)/;
function snippet(line, max = 60) {
    const clean = line.replace(/\s+/g, ' ').trim();
    return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}
function toYearMonth(year, month) {
    const padded = month.padStart(2, '0');
    return `${year}-${padded}`;
}
function rangeOf(line) {
    const match = RANGE.exec(line);
    if (!match) return null;
    return {
        start: toYearMonth(match[1] ?? '', match[2] ?? ''),
        end: toYearMonth(match[3] ?? '', match[4] ?? ''),
        rest: line.slice((match.index ?? 0) + match[0].length)
    };
}
function yearsBetween(start, end) {
    const from = Number(start.slice(0, 4));
    const to = Number(end.slice(0, 4));
    return Number.isFinite(from) && Number.isFinite(to) ? to - from : 0;
}
function levelOfSkillLine(line) {
    if (/证书|认证|等级/.test(line)) return 'certified';
    if (/熟练|使用|掌握|开发|搭建|实现|编写|调用/.test(line)) return 'used';
    return 'listed';
}
function hasKeyword(haystack, keyword) {
    const lower = haystack.toLowerCase();
    const needle = keyword.toLowerCase();
    if (needle === '') return false;
    if (/^[a-z0-9+#.]+$/.test(needle) && needle.length <= 6) {
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, 'i').test(lower);
    }
    return lower.includes(needle);
}
function scanSkills(lines) {
    const best = new Map();
    const rank = {
        listed: 0,
        used: 1,
        certified: 2
    };
    let inSkillsSection = false;
    let inSelfEval = false;
    for (const line of lines){
        if (SECTION_SKILL.test(line)) inSkillsSection = true;
        else if (SECTION_SELF.test(line) || SECTION_CERT.test(line) || PROJECT_HEADER.test(line)) inSkillsSection = false;
        if (SECTION_SELF.test(line)) inSelfEval = true;
        else if (SECTION_SKILL.test(line) || SECTION_CERT.test(line) || PROJECT_HEADER.test(line)) inSelfEval = false;
        const evidence = levelOfSkillLine(line);
        const explicit = /熟练|掌握|使用|了解|熟悉|精通|技能/.test(line);
        if (evidence === 'listed' && (inSelfEval || !inSkillsSection && !explicit)) continue;
        for (const skill of SKILLS){
            const keywords = [
                skill.name,
                ...skill.aliases
            ];
            if (!keywords.some((keyword)=>hasKeyword(line, keyword))) continue;
            const current = best.get(skill.id);
            const hit = {
                name: skill.name,
                evidence,
                source: snippet(line)
            };
            if (!current || rank[evidence] > rank[current.evidence]) best.set(skill.id, hit);
        }
    }
    const skills = [
        ...best.values()
    ].map((item)=>({
            name: item.name,
            evidence: item.evidence
        }));
    const hits = [];
    if (skills.length > 0) {
        hits.push({
            key: 'skills',
            label: '技能',
            value: skills.map((item)=>item.name).join('、'),
            source: [
                ...best.values()
            ].map((item)=>item.source).slice(0, 1).join('；'),
            confidence: 'medium'
        });
    }
    return {
        skills,
        hits
    };
}
function scanCertificates(text) {
    const found = [];
    for (const rule of CERT_RULES){
        const matched = rule.keywords.some((keyword)=>{
            if (keyword === '二级' || keyword === '三级') return /计算机\s*[二三四]级/.test(text);
            return hasKeyword(text, keyword);
        });
        if (matched && !found.some((item)=>item.name === rule.label)) found.push({
            name: rule.label
        });
    }
    return found;
}
function scanEducation(lines) {
    const hits = [];
    const notes = [];
    const education = {};
    const index = lines.findIndex((line)=>RANGE.test(line) && /(大学|学院|学校)/.test(line) && !/(公司|集团|研究院|事务所)/.test(line));
    if (index >= 0) {
        const line = lines[index] ?? '';
        const range = rangeOf(line);
        const schoolMatch = /^([^专（(]{2,24}(?:大学|学院|学校))/.exec(range?.rest ?? line.trim());
        const schoolName = schoolMatch?.[1]?.trim();
        if (schoolName) {
            education.school = schoolName;
            const known = lookupSchool(schoolName);
            if (known.tier) {
                education.schoolTier = known.tier;
                hits.push({
                    key: 'education.school',
                    label: '学校',
                    value: schoolName,
                    source: snippet(line),
                    confidence: 'high'
                });
            } else {
                hits.push({
                    key: 'education.school',
                    label: '学校',
                    value: schoolName,
                    source: snippet(line),
                    confidence: 'medium'
                });
                notes.push(`认出了学校「${schoolName}」，但它不在院校库里：请在「层级」下拉手动指定，否则会按缺失 60 分计。`);
            }
        }
        const major = /专业[：:]\s*([^\s，,；;、（(]+)/.exec(line)?.[1];
        if (major) {
            education.major = major;
            hits.push({
                key: 'education.major',
                label: '专业',
                value: major,
                source: snippet(line),
                confidence: 'high'
            });
        }
        const degreeHit = DEGREE_WORDS.find((item)=>line.includes(item.word));
        if (degreeHit) {
            education.degree = degreeHit.degree;
            hits.push({
                key: 'education.degree',
                label: '学历层次',
                value: degreeHit.degree,
                source: snippet(line),
                confidence: 'high'
            });
        } else if (range) {
            const years = yearsBetween(range.start, range.end);
            if (years >= 4) {
                education.degree = '本科';
                hits.push({
                    key: 'education.degree',
                    label: '学历层次',
                    value: '本科（按 4 年学制推断）',
                    source: snippet(line),
                    confidence: 'medium'
                });
            } else {
                notes.push('证书/学历层次没有写明，请手动选：4 年制通常填「本科」，3 年制要自己确认是硕士还是专科。');
            }
        }
        for (const follow of lines.slice(index + 1, index + 4)){
            const courses = /^主修课程[：:]\s*(.+)$/.exec(follow)?.[1];
            if (!courses) continue;
            const list = courses.replace(/[。；;]$/, '').split(/[、，,；;]/).map((item)=>item.trim()).filter((item)=>item !== '');
            if (list.length > 0) {
                education.relatedCourses = list;
                hits.push({
                    key: 'education.relatedCourses',
                    label: '相关课程',
                    value: list.join('、'),
                    source: snippet(follow),
                    confidence: 'medium'
                });
            }
            break;
        }
    }
    const gpa = /(?:GPA|绩点)[：:\s]*([0-9]{1,2}(?:\.[0-9]{1,2})?)\s*(?:\/\s*([0-9]{1,3}(?:\.[0-9]{1,2})?))?/i.exec(lines.join('\n'));
    if (gpa?.[1]) {
        education.gpa = Number(gpa[1]);
        if (gpa[2]) education.gpaScale = Number(gpa[2]);
        hits.push({
            key: 'education.gpa',
            label: 'GPA',
            value: `${gpa[1]}${gpa[2] ? ` / ${gpa[2]}` : ''}`,
            source: snippet(gpa[0]),
            confidence: 'high'
        });
    }
    const rank = /(?:排名|名次|专业排名)[^0-9%％]{0,8}([0-9]{1,3}(?:\.[0-9]{1,2})?)\s*[%％]/.exec(lines.join('\n'));
    if (rank?.[1]) {
        education.rankPct = Number(rank[1]);
        hits.push({
            key: 'education.rankPct',
            label: '排名',
            value: `前 ${rank[1]}%`,
            source: snippet(rank[0]),
            confidence: 'high'
        });
    }
    return {
        education: Object.keys(education).length > 0 ? education : null,
        hits,
        notes
    };
}
function scanExperiences(lines) {
    const experiences = [];
    const hits = [];
    const starts = lines.map((line, index)=>({
            line,
            index
        })).filter(({ line })=>RANGE.test(line) && /(公司|集团|研究院|事务所|银行|医院|科技|有限)/.test(line)).map(({ line, index })=>({
            line,
            index,
            range: rangeOf(line)
        })).filter((entry)=>entry.range !== null);
    starts.forEach((entry, position)=>{
        const rest = entry.range.rest;
        const company = /^([^\s，,；;（(]{2,30}(?:有限公司|有限责任公司|集团|研究院|事务所|银行|医院|公司|科技|有限))/.exec(rest)?.[1] ?? rest.split(/[，,；;]/)[0]?.trim();
        const role = /(?:岗位|职位|职务|担任)[：:]\s*([^\s，,；;、]+)/.exec(rest)?.[1] ?? /(实习生|工程师|开发|分析师|运营|产品经理)/.exec(rest)?.[1];
        const nextStart = starts[position + 1]?.index ?? lines.length;
        const bullets = [];
        for(let cursor = entry.index + 1; cursor < nextStart; cursor += 1){
            const candidate = (lines[cursor] ?? '').trim();
            if (candidate === '') continue;
            if (PROJECT_HEADER.test(candidate)) break;
            if (SECTION_SKILL.test(candidate) || SECTION_SELF.test(candidate) || SECTION_CERT.test(candidate)) break;
            if (/^(在校期间|项目经历|实习经历|工作经历|教育经历|教育背景)/.test(candidate)) continue;
            bullets.push(candidate.replace(/^[·•\-]\s*/, ''));
        }
        const months = monthsBetween(entry.range.start, entry.range.end);
        const isInternship = /实习|intern|Intern/.test(`${rest}${bullets.join('')}`);
        const experience = {
            role: role ?? '（未写明岗位）',
            start: entry.range.start,
            end: entry.range.end
        };
        if (company) experience.company = company;
        if (months !== null) experience.months = months;
        if (isInternship) experience.kind = 'internship';
        if (bullets.length > 0) experience.bullets = bullets.slice(0, 8);
        experiences.push(experience);
        hits.push({
            key: `experience.${position}`,
            label: isInternship ? '实习经历' : '工作经历',
            value: `${company ?? '（未识别公司）'}${role ? ` · ${role}` : ''}（${entry.range.start} ~ ${entry.range.end}）`,
            source: snippet(entry.line),
            confidence: company ? 'high' : 'medium'
        });
    });
    return {
        experiences,
        hits
    };
}
function scanProjects(lines) {
    const projects = [];
    const hits = [];
    const headerIndex = lines.findIndex((line)=>PROJECT_HEADER.test(line.trim()) && line.trim().length <= 24);
    if (headerIndex < 0) return {
        projects,
        hits
    };
    const startIndex = headerIndex + 1;
    const blocks = [];
    for(let cursor = startIndex; cursor < lines.length; cursor += 1){
        const line = (lines[cursor] ?? '').trim();
        if (line === '') continue;
        if (SECTION_SKILL.test(line) || SECTION_SELF.test(line) || SECTION_CERT.test(line)) break;
        const heading = /^\d{1,2}\s*[、.)]\s*(.+)$/.exec(line);
        if (heading?.[1]) {
            blocks.push({
                name: heading[1].trim(),
                description: []
            });
            continue;
        }
        const current = blocks.at(-1);
        if (current) current.description.push(line);
    }
    blocks.forEach((block, position)=>{
        const description = block.description;
        const joined = description.join('');
        const project = {
            name: block.name
        };
        const role = /(独立|主导|负责)/.test(joined) ? /(独立|主导)/.test(joined) ? '主导' : '负责' : /参与|协助/.test(joined) ? '参与' : undefined;
        if (role) project.role = role;
        const stack = SKILLS.filter((skill)=>[
                skill.name,
                ...skill.aliases
            ].some((keyword)=>hasKeyword(joined, keyword))).map((skill)=>skill.name);
        if (stack.length > 0) project.stack = stack.slice(0, 8);
        const links = joined.match(URL);
        if (links) project.links = [
            ...new Set(links)
        ].slice(0, 3);
        const quantified = description.filter((line)=>/\d/.test(line) && /[%％]|人|次|万|千|倍|ms|qps|分|个|项/.test(line));
        if (quantified.length > 0) project.metrics = quantified.slice(0, 2).map((line)=>snippet(line, 40));
        const awards = description.filter((line)=>/奖|荣誉|一等奖|二等奖|三等奖/.test(line));
        if (awards.length > 0) project.awards = awards.slice(0, 2).map((line)=>snippet(line, 40));
        if (/上线|已部署|部署到|发布/.test(joined)) project.isOnline = true;
        projects.push(project);
        hits.push({
            key: `project.${position}`,
            label: '项目',
            value: block.name,
            source: snippet(description[0] ?? block.name),
            confidence: 'medium'
        });
    });
    return {
        projects,
        hits
    };
}
export function parseResumeText(rawText) {
    const notes = [];
    const hits = [];
    const profile = {};
    const text = rawText.replace(/\r\n?/g, '\n');
    const lines = text.split('\n').map((line)=>line.trim()).filter((line)=>line !== '');
    if (text.replace(/\s/g, '').length < 20) {
        return {
            profile,
            hits,
            notes: [
                '没有读到文字内容，无法识别字段（文件可能是扫描件）'
            ]
        };
    }
    const education = scanEducation(lines);
    if (education.education) profile.education = education.education;
    hits.push(...education.hits);
    notes.push(...education.notes);
    const experience = scanExperiences(lines);
    if (experience.experiences.length > 0) profile.experiences = experience.experiences;
    hits.push(...experience.hits);
    const projects = scanProjects(lines);
    if (projects.projects.length > 0) profile.projects = projects.projects;
    hits.push(...projects.hits);
    const skills = scanSkills(lines);
    if (skills.skills.length > 0) profile.skills = skills.skills;
    hits.push(...skills.hits);
    const certificates = scanCertificates(text);
    if (certificates.length > 0) {
        profile.certificates = certificates;
        hits.push({
            key: 'certificates',
            label: '证书',
            value: certificates.map((item)=>item.name).join('、'),
            source: snippet(lines.find((line)=>/证书|四六级|雅思|托福|计cet|计算机/.test(line)) ?? certificates[0]?.name ?? ''),
            confidence: 'medium'
        });
    }
    if (hits.length === 0) notes.push('没有识别出可用字段：格式可能比较特殊，请手动填写。');
    return {
        profile,
        hits,
        notes
    };
}
