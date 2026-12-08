/**
 * 简历纯文本 → 评分表单字段（纯规则，零依赖，不调用任何模型）。
 *
 * 设计原则：
 *   1. 只认「有把握」的字段。认不准就留空，让用户自己填 —— 宁缺毋滥，
 *      因为表单算错分比少填一个字段更糟（用户会以为系统算错了）。
 *   2. 每个命中都带 source（原文片段），页面可以把「从哪一句读到的」摊开来给人看。
 *   3. 不猜层级：学校名认得出来才填 schoolTier，认不出来只填 school 文本并给 note，
 *      由用户自己在下拉里选（这一点与评分内核的「未收录 → 60 分 + 记录原因」一致）。
 */

import { lookupSchool } from '../scoring/education.ts';
import { monthsBetween } from '../scoring/text.ts';
import { CERT_RULES, SKILLS } from '../../data/role-requirements.ts';
import type {
  CertificateInput,
  Degree,
  EducationInput,
  ExperienceInput,
  ProjectInput,
  ResumeProfile,
  SkillEvidence,
  SkillInput,
} from '../scoring/types.ts';

export interface FieldHit {
  key: string;
  label: string;
  value: string;
  /** 命中所在的原文片段（截断到 60 字） */
  source: string;
  confidence: 'high' | 'medium';
}

export interface ParsedResume {
  /** 只包含识别成功的字段；没识别到的键根本不存在，便于页面「只填空位」 */
  profile: Partial<ResumeProfile>;
  hits: FieldHit[];
  notes: string[];
}

const RANGE = /(\d{4})\s*[.\-/年]\s*(\d{1,2})\s*月?\s*[-–—~～至到]\s*(\d{4})\s*[.\-/年]\s*(\d{1,2})\s*月?/;
const URL = /https?:\/\/[^\s，,、；;）)】]+/g;
const DEGREE_WORDS: Array<{ word: string; degree: Degree }> = [
  { word: '博士', degree: '博士' },
  { word: '硕士', degree: '硕士' },
  { word: '研究生', degree: '硕士' },
  { word: '本科', degree: '本科' },
  { word: '学士', degree: '本科' },
  { word: '专科', degree: '专科' },
];

const SECTION_SKILL = /^(专业技能|技能|技能证书|技能特长|个人技能)/;
const SECTION_SELF = /^(自我评价|自我介绍|个人评价|关于我)/;
const SECTION_CERT = /^(证书|奖项|荣誉|获奖)/;
/**
 * 项目区的小标题。必须够窄：简历里「实习期间参与多项大模型应用项目开发…：」
 * 这种句子也含「项目」，早期误当成项目区标题，结果把实习的编号要点全当成了项目。
 */
const PROJECT_HEADER = /^(在校期间|项目经历|项目经验|项目实践|实践经历|科研经历|主要项目)/;
/** 很多简历的技能区没有小标题，直接就是「熟练使用…」这种句子，靠这个兜住 */
const SKILL_LINE = /^(熟练|掌握|了解|精通|熟悉|能够|具备|会用)/;

function snippet(line: string, max = 60): string {
  const clean = line.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function toYearMonth(year: string, month: string): string {
  const padded = month.padStart(2, '0');
  return `${year}-${padded}`;
}

function rangeOf(line: string): { start: string; end: string; rest: string } | null {
  const match = RANGE.exec(line);
  if (!match) return null;
  return {
    start: toYearMonth(match[1] ?? '', match[2] ?? ''),
    end: toYearMonth(match[3] ?? '', match[4] ?? ''),
    rest: line.slice((match.index ?? 0) + match[0].length),
  };
}

function yearsBetween(start: string, end: string): number {
  const from = Number(start.slice(0, 4));
  const to = Number(end.slice(0, 4));
  return Number.isFinite(from) && Number.isFinite(to) ? to - from : 0;
}

function levelOfSkillLine(line: string): SkillEvidence {
  if (/证书|认证|等级/.test(line)) return 'certified';
  if (/熟练|使用|掌握|开发|搭建|实现|编写|调用/.test(line)) return 'used';
  return 'listed';
}

/** 短别名（c、go、js、r）必须按词边界匹配，否则 "c" 会匹配到任何英文单词里 */
function hasKeyword(haystack: string, keyword: string): boolean {
  const lower = haystack.toLowerCase();
  const needle = keyword.toLowerCase();
  if (needle === '') return false;
  if (/^[a-z0-9+#.]+$/.test(needle) && needle.length <= 6) {
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9+#])${escaped}([^a-z0-9+#]|$)`, 'i').test(lower);
  }
  return lower.includes(needle);
}

function scanSkills(lines: string[]): { skills: SkillInput[]; hits: FieldHit[] } {
  const best = new Map<string, { name: string; evidence: SkillEvidence; source: string }>();
  const rank: Record<SkillEvidence, number> = { listed: 0, used: 1, certified: 2 };

  let inSkillsSection = false;
  let inSelfEval = false;
  for (const line of lines) {
    if (SECTION_SKILL.test(line)) inSkillsSection = true;
    else if (SECTION_SELF.test(line) || SECTION_CERT.test(line) || PROJECT_HEADER.test(line)) inSkillsSection = false;

    // 自我评价里常写「文案能力强」「沟通表达能力好」，那是形容词不是技能清单
    if (SECTION_SELF.test(line)) inSelfEval = true;
    else if (SECTION_SKILL.test(line) || SECTION_CERT.test(line) || PROJECT_HEADER.test(line)) inSelfEval = false;

    const evidence = levelOfSkillLine(line);
    // 只被「列出来」的词很容易误伤（「统计校验备案材料」里的「统计」），
    // 只在技能区、或明确的掌握句里、或自我评价之外的正文才认。
    const explicit = /熟练|掌握|使用|了解|熟悉|精通|技能/.test(line);
    if (evidence === 'listed' && (inSelfEval || (!inSkillsSection && !explicit))) continue;

    for (const skill of SKILLS) {
      const keywords = [skill.name, ...skill.aliases];
      if (!keywords.some((keyword) => hasKeyword(line, keyword))) continue;
      const current = best.get(skill.id);
      const hit = { name: skill.name, evidence, source: snippet(line) };
      if (!current || rank[evidence] > rank[current.evidence]) best.set(skill.id, hit);
    }
  }

  const skills = [...best.values()].map((item) => ({ name: item.name, evidence: item.evidence }));
  const hits: FieldHit[] = [];
  if (skills.length > 0) {
    hits.push({
      key: 'skills',
      label: '技能',
      value: skills.map((item) => item.name).join('、'),
      source: [...best.values()].map((item) => item.source).slice(0, 1).join('；'),
      confidence: 'medium',
    });
  }
  return { skills, hits };
}

function scanCertificates(text: string): CertificateInput[] {
  const found: CertificateInput[] = [];
  for (const rule of CERT_RULES) {
    const matched = rule.keywords.some((keyword) => {
      // 「二级 / 三级」单独出现太容易误伤（二级缓存、三级菜单），限定计算机等级考试语境
      if (keyword === '二级' || keyword === '三级') return /计算机\s*[二三四]级/.test(text);
      return hasKeyword(text, keyword);
    });
    if (matched && !found.some((item) => item.name === rule.label)) found.push({ name: rule.label });
  }
  return found;
}

function scanEducation(lines: string[]): { education: EducationInput | null; hits: FieldHit[]; notes: string[] } {
  const hits: FieldHit[] = [];
  const notes: string[] = [];
  const education: EducationInput = {};

  const index = lines.findIndex(
    (line) => RANGE.test(line) && /(大学|学院|学校)/.test(line) && !/(公司|集团|研究院|事务所)/.test(line),
  );

  if (index >= 0) {
    const line = lines[index] ?? '';
    const range = rangeOf(line);

    // 贪心取长：`南京大学金陵学院` 要整串拿出来去查库（查不到会提示手选），
    // 不能截成 `南京大学` 直接按 C9 算。
    const schoolMatch = /^([^专（(]{2,24}(?:大学|学院|学校))/.exec(range?.rest ?? line.trim());
    const schoolName = schoolMatch?.[1]?.trim();
    if (schoolName) {
      education.school = schoolName;
      const known = lookupSchool(schoolName);
      if (known.tier) {
        education.schoolTier = known.tier;
        hits.push({ key: 'education.school', label: '学校', value: schoolName, source: snippet(line), confidence: 'high' });
      } else {
        hits.push({ key: 'education.school', label: '学校', value: schoolName, source: snippet(line), confidence: 'medium' });
        notes.push(`认出了学校「${schoolName}」，但它不在院校库里：请在「层级」下拉手动指定，否则会按缺失 60 分计。`);
      }
    }

    const major = /专业[：:]\s*([^\s，,；;、（(]+)/.exec(line)?.[1];
    if (major) {
      education.major = major;
      hits.push({ key: 'education.major', label: '专业', value: major, source: snippet(line), confidence: 'high' });
    }

    const degreeHit = DEGREE_WORDS.find((item) => line.includes(item.word));
    if (degreeHit) {
      education.degree = degreeHit.degree;
      hits.push({ key: 'education.degree', label: '学历层次', value: degreeHit.degree, source: snippet(line), confidence: 'high' });
    } else if (range) {
      // 4 年制基本就是本科；3 年制可能是硕士也可能是专科，宁可不填
      const years = yearsBetween(range.start, range.end);
      if (years >= 4) {
        education.degree = '本科';
        hits.push({
          key: 'education.degree',
          label: '学历层次',
          value: '本科（按 4 年学制推断）',
          source: snippet(line),
          confidence: 'medium',
        });
      } else {
        notes.push('证书/学历层次没有写明，请手动选：4 年制通常填「本科」，3 年制要自己确认是硕士还是专科。');
      }
    }

    // 主修课程：紧跟在教育经历后面的几行
    for (const follow of lines.slice(index + 1, index + 4)) {
      const courses = /^主修课程[：:]\s*(.+)$/.exec(follow)?.[1];
      if (!courses) continue;
      const list = courses
        .replace(/[。；;]$/, '')
        .split(/[、，,；;]/)
        .map((item) => item.trim())
        .filter((item) => item !== '');
      if (list.length > 0) {
        education.relatedCourses = list;
        hits.push({
          key: 'education.relatedCourses',
          label: '相关课程',
          value: list.join('、'),
          source: snippet(follow),
          confidence: 'medium',
        });
      }
      break;
    }
  }

  const gpa = /(?:GPA|绩点)[：:\s]*([0-9]{1,2}(?:\.[0-9]{1,2})?)\s*(?:\/\s*([0-9]{1,3}(?:\.[0-9]{1,2})?))?/i.exec(
    lines.join('\n'),
  );
  if (gpa?.[1]) {
    education.gpa = Number(gpa[1]);
    if (gpa[2]) education.gpaScale = Number(gpa[2]);
    hits.push({ key: 'education.gpa', label: 'GPA', value: `${gpa[1]}${gpa[2] ? ` / ${gpa[2]}` : ''}`, source: snippet(gpa[0]), confidence: 'high' });
  }

  const rank = /(?:排名|名次|专业排名)[^0-9%％]{0,8}([0-9]{1,3}(?:\.[0-9]{1,2})?)\s*[%％]/.exec(lines.join('\n'));
  if (rank?.[1]) {
    education.rankPct = Number(rank[1]);
    hits.push({ key: 'education.rankPct', label: '排名', value: `前 ${rank[1]}%`, source: snippet(rank[0]), confidence: 'high' });
  }

  return { education: Object.keys(education).length > 0 ? education : null, hits, notes };
}

function scanExperiences(lines: string[]): { experiences: ExperienceInput[]; hits: FieldHit[] } {
  const experiences: ExperienceInput[] = [];
  const hits: FieldHit[] = [];

  const starts = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => RANGE.test(line) && /(公司|集团|研究院|事务所|银行|医院|科技|有限)/.test(line))
    .map(({ line, index }) => ({ line, index, range: rangeOf(line) }))
    .filter((entry): entry is { line: string; index: number; range: { start: string; end: string; rest: string } } => entry.range !== null);

  starts.forEach((entry, position) => {
    const rest = entry.range.rest;
    // 贪心取长的公司名：`某某信息科技有限公司` 不能被截成 `某某信息科技`
    const company =
      /^([^\s，,；;（(]{2,30}(?:有限公司|有限责任公司|集团|研究院|事务所|银行|医院|公司|科技|有限))/.exec(rest)?.[1] ??
      rest.split(/[，,；;]/)[0]?.trim();
    const role = /(?:岗位|职位|职务|担任)[：:]\s*([^\s，,；;、]+)/.exec(rest)?.[1] ?? /(实习生|工程师|开发|分析师|运营|产品经理)/.exec(rest)?.[1];

    const nextStart = starts[position + 1]?.index ?? lines.length;
    const bullets: string[] = [];
    for (let cursor = entry.index + 1; cursor < nextStart; cursor += 1) {
      const candidate = (lines[cursor] ?? '').trim();
      if (candidate === '') continue;
      if (PROJECT_HEADER.test(candidate)) break;
      if (SECTION_SKILL.test(candidate) || SECTION_SELF.test(candidate) || SECTION_CERT.test(candidate)) break;
      if (/^(在校期间|项目经历|实习经历|工作经历|教育经历|教育背景)/.test(candidate)) continue;
      bullets.push(candidate.replace(/^[·•\-]\s*/, ''));
    }

    const months = monthsBetween(entry.range.start, entry.range.end);
    const isInternship = /实习|intern|Intern/.test(`${rest}${bullets.join('')}`);
    const experience: ExperienceInput = {
      role: role ?? '（未写明岗位）',
      start: entry.range.start,
      end: entry.range.end,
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
      confidence: company ? 'high' : 'medium',
    });
  });

  return { experiences, hits };
}

function scanProjects(lines: string[]): { projects: ProjectInput[]; hits: FieldHit[] } {
  const projects: ProjectInput[] = [];
  const hits: FieldHit[] = [];

  const headerIndex = lines.findIndex((line) => PROJECT_HEADER.test(line.trim()) && line.trim().length <= 24);
  if (headerIndex < 0) return { projects, hits };
  const startIndex = headerIndex + 1;

  const blocks: Array<{ name: string; description: string[] }> = [];
  for (let cursor = startIndex; cursor < lines.length; cursor += 1) {
    const line = (lines[cursor] ?? '').trim();
    if (line === '') continue;
    if (SECTION_SKILL.test(line) || SECTION_SELF.test(line) || SECTION_CERT.test(line)) break;

    const heading = /^\d{1,2}\s*[、.)]\s*(.+)$/.exec(line);
    if (heading?.[1]) {
      blocks.push({ name: heading[1].trim(), description: [] });
      continue;
    }
    const current = blocks.at(-1);
    if (current) current.description.push(line);
  }

  blocks.forEach((block, position) => {
    const description = block.description;
    const joined = description.join('');

    const project: ProjectInput = { name: block.name };

    const role = /(独立|主导|负责)/.test(joined) ? (/(独立|主导)/.test(joined) ? '主导' : '负责') : /参与|协助/.test(joined) ? '参与' : undefined;
    if (role) project.role = role;

    const stack = SKILLS.filter((skill) => [skill.name, ...skill.aliases].some((keyword) => hasKeyword(joined, keyword))).map(
      (skill) => skill.name,
    );
    if (stack.length > 0) project.stack = stack.slice(0, 8);

    const links = joined.match(URL);
    if (links) project.links = [...new Set(links)].slice(0, 3);

    const quantified = description.filter((line) => /\d/.test(line) && /[%％]|人|次|万|千|倍|ms|qps|分|个|项/.test(line));
    if (quantified.length > 0) project.metrics = quantified.slice(0, 2).map((line) => snippet(line, 40));

    const awards = description.filter((line) => /奖|荣誉|一等奖|二等奖|三等奖/.test(line));
    if (awards.length > 0) project.awards = awards.slice(0, 2).map((line) => snippet(line, 40));

    if (/上线|已部署|部署到|发布/.test(joined)) project.isOnline = true;

    projects.push(project);
    hits.push({
      key: `project.${position}`,
      label: '项目',
      value: block.name,
      source: snippet(description[0] ?? block.name),
      confidence: 'medium',
    });
  });

  return { projects, hits };
}

export function parseResumeText(rawText: string): ParsedResume {
  const notes: string[] = [];
  const hits: FieldHit[] = [];
  const profile: Partial<ResumeProfile> = {};

  const text = rawText.replace(/\r\n?/g, '\n');
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  if (text.replace(/\s/g, '').length < 20) {
    return { profile, hits, notes: ['没有读到文字内容，无法识别字段（文件可能是扫描件）'] };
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
      value: certificates.map((item) => item.name).join('、'),
      source: snippet(lines.find((line) => /证书|四六级|雅思|托福|计cet|计算机/.test(line)) ?? certificates[0]?.name ?? ''),
      confidence: 'medium',
    });
  }

  if (hits.length === 0) notes.push('没有识别出可用字段：格式可能比较特殊，请手动填写。');

  return { profile, hits, notes };
}
