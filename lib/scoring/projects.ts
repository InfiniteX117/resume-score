/**
 * 项目维度（权重 15）
 *   S_proj = 0.35·P1(相关性与复杂度) + 0.40·P2(个人贡献与可验证性) + 0.25·P3(产出与影响)
 *
 * 多个项目时：0.7×最好项目 + 0.3×平均，避免「堆一堆小作业」把分刷上去。
 */

import { ABSENT_FLOOR, MISSING_SCORE, WEIGHTS, clamp, roundTo, weightedScore } from './config.ts';
import type { DimensionResult, ProjectInput } from './types.ts';

interface ProjectSub {
  p1: number;
  p2: number;
  p3: number;
  name: string;
}

function scoreOne(project: ProjectInput): ProjectSub {
  const stack = project.stack ?? [];
  const metrics = project.metrics ?? [];
  const links = project.links ?? [];
  const awards = project.awards ?? [];

  const p1 = clamp(
    40 +
      (stack.length >= 3 ? 10 : 0) +
      ((project.teamSize ?? 1) >= 2 ? 10 : 0) +
      (project.isOnline ? 15 : 0) +
      (metrics.length > 0 ? 10 : 0) +
      (awards.length > 0 ? 15 : 0),
  );

  const p2 = clamp((project.role ? 25 : 0) + (metrics.length > 0 ? 35 : 0) + (links.length > 0 ? 40 : 0));

  const p3 = clamp(
    (project.isOnline ? 30 : 0) + (metrics.length > 0 ? 30 : 0) + (links.length > 0 ? 20 : 0) + (awards.length > 0 ? 20 : 0),
  );

  return { p1, p2, p3, name: project.name };
}

/** 0.7×最高 + 0.3×平均 */
function aggregate(values: number[]): number {
  if (values.length === 0) return 0;
  const max = Math.max(...values);
  const avg = values.reduce((s, v) => s + v, 0) / values.length;
  return clamp(0.7 * max + 0.3 * avg);
}

export function scoreProjects(projects: ProjectInput[] | undefined): DimensionResult {
  const weight = WEIGHTS.projects;
  const base = { key: 'projects' as const, label: '项目', weight };

  if (projects === undefined) {
    return {
      ...base,
      score: MISSING_SCORE,
      weighted: weightedScore(MISSING_SCORE, weight),
      status: 'missing',
      subScores: [],
      evidence: [],
      deductions: [],
      missingReasons: ['未抽取到项目信息，按中性分 60 计（可手动补充后重算）'],
    };
  }

  if (projects.length === 0) {
    return {
      ...base,
      score: ABSENT_FLOOR.projects ?? 0,
      weighted: weightedScore(ABSENT_FLOOR.projects ?? 0, weight),
      status: 'absent',
      subScores: [],
      evidence: ['简历中确认没有项目经历'],
      deductions: [],
      missingReasons: [],
    };
  }

  const scored = projects.map(scoreOne);
  const p1 = aggregate(scored.map((s) => s.p1));
  const p2 = aggregate(scored.map((s) => s.p2));
  const p3 = aggregate(scored.map((s) => s.p3));

  const evidence = scored.map(
    (s) => `项目「${s.name}」：复杂度 ${s.p1} / 贡献可验证 ${s.p2} / 产出影响 ${s.p3}`,
  );
  const deductions: string[] = [];
  const missingReasons: string[] = [];

  if (scored.some((s) => s.p2 < 60)) {
    missingReasons.push('至少一个项目缺少「明确角色 + 量化结果 + 代码/上线链接」三项中的两项');
  }
  if (projects.length > 3) {
    deductions.push(`项目数量 ${projects.length} 个，只按最好项目与平均分加权，堆数量不能提分`);
  }

  const score = roundTo(0.35 * p1 + 0.4 * p2 + 0.25 * p3, 1);

  return {
    key: 'projects',
    label: '项目',
    score,
    weight,
    weighted: weightedScore(score, weight),
    status: 'scored',
    subScores: [
      { key: 'p1', label: '相关性与复杂度', score: roundTo(p1, 1), weight: 35, reason: `${projects.length} 个项目` },
      { key: 'p2', label: '个人贡献与可验证性', score: roundTo(p2, 1), weight: 40, reason: '角色/量化/链接' },
      { key: 'p3', label: '产出与影响', score: roundTo(p3, 1), weight: 25, reason: '上线/用户/开源/获奖' },
    ],
    evidence,
    deductions,
    missingReasons,
    detail: { projectCount: projects.length, p1: roundTo(p1, 1), p2: roundTo(p2, 1), p3: roundTo(p3, 1) },
  };
}
