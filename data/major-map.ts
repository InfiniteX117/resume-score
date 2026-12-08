/**
 * 专业 → 专业大类 → 目标方向 的映射表。
 *
 * M1（专业对口度）取 CATEGORY_ROLE_MATCH[category][role]：
 *   high=100 / medium=75 / low=50 / none=35
 * 专业名匹配不到任何关键词时，按「缺失」处理（60 + 原因），不硬猜。
 */

import type { TargetRole } from '../lib/scoring/types.ts';

export type MajorCategory =
  | 'cs'
  | 'software'
  | 'ee'
  | 'automation'
  | 'math'
  | 'business'
  | 'humanities'
  | 'design'
  | 'mech'
  | 'medicine';

export type MatchLevel = 'high' | 'medium' | 'low' | 'none';

export interface MajorRule {
  category: MajorCategory;
  label: string;
  /** 按顺序匹配，先命中先算；越具体的规则越靠前 */
  keywords: string[];
}

export const MAJOR_RULES: MajorRule[] = [
  { category: 'software', label: '软件工程类', keywords: ['软件工程', '软件技术', '计算机软件'] },
  {
    category: 'cs',
    label: '计算机类',
    keywords: ['计算机', '网络工程', '信息安全', '人工智能', '物联网', '数据科学与大数据', '智能科学'],
  },
  { category: 'math', label: '数学统计类', keywords: ['信息与计算科学', '数学', '统计', '物理'] },
  {
    category: 'ee',
    label: '电子信息类',
    keywords: ['电子', '通信', '微电子', '集成电路', '光电', '信息工程', '电子信息'],
  },
  { category: 'automation', label: '自动化类', keywords: ['自动化', '电气', '控制', '机器人'] },
  { category: 'design', label: '设计艺术类', keywords: ['设计', '美术', '艺术', '视觉传达', '数字媒体', '动画'] },
  { category: 'medicine', label: '医药类', keywords: ['临床', '医学', '药学', '护理', '口腔', '中医', '公共卫生'] },
  {
    category: 'business',
    label: '经管类',
    keywords: ['经济', '金融', '会计', '财务', '工商管理', '市场营销', '国际贸易', '审计', '物流', '电子商务'],
  },
  {
    category: 'humanities',
    label: '人文社科类',
    keywords: ['汉语言', '新闻', '传播', '英语', '外语', '法学', '教育', '历史', '哲学', '社会学', '行政管理'],
  },
  {
    category: 'mech',
    label: '机械材料土木类',
    keywords: ['机械', '材料', '土木', '建筑', '车辆', '能源', '化工', '环境', '水利'],
  },
];

/** 每个专业大类对各目标方向的对口程度 */
export const CATEGORY_ROLE_MATCH: Record<MajorCategory, Record<TargetRole, MatchLevel>> = {
  cs: {
    back_end: 'high',
    front_end: 'high',
    algorithm: 'high',
    data: 'high',
    test: 'high',
    product: 'medium',
    operation: 'low',
    finance: 'low',
    hardware: 'low',
  },
  software: {
    back_end: 'high',
    front_end: 'high',
    algorithm: 'high',
    data: 'high',
    test: 'high',
    product: 'medium',
    operation: 'low',
    finance: 'low',
    hardware: 'low',
  },
  ee: {
    back_end: 'medium',
    front_end: 'low',
    algorithm: 'medium',
    data: 'medium',
    test: 'high',
    product: 'low',
    operation: 'none',
    finance: 'none',
    hardware: 'high',
  },
  automation: {
    back_end: 'medium',
    front_end: 'low',
    algorithm: 'medium',
    data: 'medium',
    test: 'high',
    product: 'low',
    operation: 'none',
    finance: 'none',
    hardware: 'high',
  },
  math: {
    back_end: 'medium',
    front_end: 'low',
    algorithm: 'high',
    data: 'high',
    test: 'medium',
    product: 'low',
    operation: 'none',
    finance: 'high',
    hardware: 'none',
  },
  business: {
    back_end: 'low',
    front_end: 'none',
    algorithm: 'none',
    data: 'medium',
    test: 'none',
    product: 'medium',
    operation: 'high',
    finance: 'high',
    hardware: 'none',
  },
  humanities: {
    back_end: 'none',
    front_end: 'none',
    algorithm: 'none',
    data: 'low',
    test: 'none',
    product: 'medium',
    operation: 'high',
    finance: 'low',
    hardware: 'none',
  },
  design: {
    back_end: 'none',
    front_end: 'medium',
    algorithm: 'none',
    data: 'low',
    test: 'none',
    product: 'high',
    operation: 'high',
    finance: 'none',
    hardware: 'none',
  },
  mech: {
    back_end: 'low',
    front_end: 'none',
    algorithm: 'low',
    data: 'low',
    test: 'medium',
    product: 'low',
    operation: 'none',
    finance: 'none',
    hardware: 'high',
  },
  medicine: {
    back_end: 'none',
    front_end: 'none',
    algorithm: 'none',
    data: 'low',
    test: 'none',
    product: 'low',
    operation: 'low',
    finance: 'none',
    hardware: 'none',
  },
};

/** 用户没选目标方向时，按专业推断一个默认方向（并明确告知用户这是推断） */
export const CATEGORY_DEFAULT_ROLE: Record<MajorCategory, TargetRole | null> = {
  cs: 'back_end',
  software: 'back_end',
  ee: 'hardware',
  automation: 'hardware',
  math: 'algorithm',
  business: 'finance',
  humanities: 'operation',
  design: 'product',
  mech: 'hardware',
  medicine: null,
};

export const MATCH_SCORE: Record<MatchLevel, number> = {
  high: 100,
  medium: 75,
  low: 50,
  none: 35,
};
