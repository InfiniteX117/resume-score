/**
 * 简历评分内核 - 类型定义
 *
 * 设计约定（非常重要）：
 * - 字段为 `undefined` 表示「没有抽取到 / 信息未提供」→ 该维度按中性分 60 处理并记录原因；
 * - 字段为空数组 `[]` 表示「确认没有这段经历」→ 该维度按底分处理。
 *   解析器必须显式区分这两种情况，不要把「没解析到」当成「没有」。
 */

export const DIMENSION_KEYS = [
  'education',
  'experience',
  'skills',
  'projects',
  'major',
] as const;

export type DimensionKey = (typeof DIMENSION_KEYS)[number];

/** 院校层级。规范中的七档 + 规范未覆盖的专科 / 海外。 */
export type SchoolTier =
  | 'c9'
  | 'project985'
  | 'project211'
  | 'doubleFirstClass'
  | 'ben1'
  | 'ben2'
  | 'minban'
  | 'vocational'
  | 'overseas';

export type Degree = '专科' | '本科' | '硕士' | '博士';

/** 培养方式：普通全日制 / 非全日制 / 自考 / 专升本 */
export type StudyMode = 'fullTime' | 'partTime' | 'selfStudy' | 'upgraded';

export interface SchoolRecord {
  /** 官方全称 */
  name: string;
  /** 简称、曾用名、常见误写 */
  aliases?: string[];
  province?: string;
  tier: SchoolTier;
  /** 数据口径备注，例如「独立学院」「近似分档」 */
  note?: string;
  /**
   * 该分档是推算出来的（一本/二本没有官方名单）。
   * 页面必须提示「近似值，可按实际批次手动纠正」，不能当成事实。
   */
  approximate?: boolean;
}

export interface EducationInput {
  /** 用户填写的院校原文 */
  school?: string;
  /** 手动指定的层级（优先于院校库匹配，用于用户纠正） */
  schoolTier?: SchoolTier;
  /** 海外院校 QS 排名（仅 tier = overseas 时使用） */
  qsRank?: number | null;
  degree?: Degree;
  major?: string;
  /** 百分制 GPA 请同时给 gpaScale = 100 */
  gpa?: number | null;
  gpaScale?: number | null;
  /** 排名百分位：前 5% 填 5 */
  rankPct?: number | null;
  studyMode?: StudyMode;
  /** 辅修 / 双学位 */
  minor?: string[];
  /** 与目标方向相关的自修课程 */
  relatedCourses?: string[];
}

export type ExperienceKind = 'internship' | 'campus';
export type Relevance = 'high' | 'medium' | 'low';

export interface ExperienceInput {
  company?: string;
  role: string;
  kind?: ExperienceKind;
  start?: string;
  end?: string;
  /** 时长（月）。缺失时按 3 个月估算并记录 */
  months?: number | null;
  relevance?: Relevance;
  bullets?: string[];
}

export interface ProjectInput {
  name: string;
  role?: string;
  stack?: string[];
  /** 量化结果，例如「日活 3000」「QPS 500」 */
  metrics?: string[];
  /** GitHub / 上线地址 */
  links?: string[];
  awards?: string[];
  teamSize?: number;
  isOnline?: boolean;
}

export type SkillEvidence = 'used' | 'listed' | 'certified';

export interface SkillInput {
  name: string;
  evidence?: SkillEvidence;
  level?: string;
}

export interface CertificateInput {
  name: string;
  level?: string;
}

/**
 * 目标方向。前 8 个是通用互联网岗位族，hardware 覆盖电子/自动化/机械类
 * （规范里的「专业」维度需要它，否则工科简历会被系统性低估）。
 */
export type TargetRole =
  | 'back_end'
  | 'front_end'
  | 'algorithm'
  | 'data'
  | 'test'
  | 'product'
  | 'operation'
  | 'finance'
  | 'hardware';

export interface ResumeProfile {
  education: EducationInput;
  experiences?: ExperienceInput[];
  projects?: ProjectInput[];
  skills?: SkillInput[];
  certificates?: CertificateInput[];
  targetRole?: TargetRole;
}

export interface SubScore {
  key: string;
  label: string;
  /** 0-100 */
  score: number;
  /** 子项权重，合计 100 */
  weight: number;
  reason?: string;
}

export type DimensionStatus = 'scored' | 'missing' | 'absent';

export interface DimensionResult {
  key: DimensionKey;
  label: string;
  /** 0-100，保留 1 位小数 */
  score: number;
  /** 总分权重，25 / 25 / 25 / 15 / 10 */
  weight: number;
  /** score * weight / 100，保留 2 位小数 */
  weighted: number;
  status: DimensionStatus;
  subScores: SubScore[];
  evidence: string[];
  deductions: string[];
  missingReasons: string[];
  detail?: Record<string, string | number | boolean | null>;
}

export interface Suggestion {
  dimension: DimensionKey;
  title: string;
  detail: string;
  /** 补齐后预计提升的总分 */
  potentialGain: number;
}

export type GradeBand = 'A' | 'B' | 'C' | 'D' | 'E';

export interface ScoreReport {
  total: number;
  /** 展示用整数 */
  displayTotal: number;
  grade: { band: GradeBand; label: string };
  dimensions: DimensionResult[];
  suggestions: Suggestion[];
  warnings: string[];
  meta: {
    ruleVersion: string;
    scoredAt: string;
    targetRole: TargetRole | null;
    roleInferred: boolean;
  };
}
