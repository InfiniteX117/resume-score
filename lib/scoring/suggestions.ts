/**
 * 提分建议：按「补齐后能拿到的加权分」排序，只给前 3 条，避免列表变成鸡汤。
 *
 * 缺口计算：目标分（缺失维度按 75，其余按 100）与本维度当前分的差 × 权重。
 * 这是「潜在收益上限」而不是承诺值，页面上必须这样标注。
 */

import { roundTo } from './config.ts';
import type { DimensionResult, Suggestion } from './types.ts';

const ADVICE: Record<string, { title: string; detail: string }> = {
  education: {
    title: '确认院校层级',
    detail: '学历分只由院校层级决定：若院校未被识别（按 60 计），请手动选择正确档位；分校区按主体校、独立学院按民办计。',
  },
  experience: {
    title: '补一段对口实习',
    detail: '相关性高的实习每满 1 个月约 +0.44 分（8 分/月 × 55% × 25% 权重），满 12 个月封顶；没有实习时先补校园实践与量化成果。',
  },
  skills: {
    title: '补齐必备技能并给证据',
    detail: '技能分 45% 看岗位必备项覆盖、35% 看证据强度：把「仅罗列」的技能写进项目/实习里，并补齐目标方向的必备项；堆 12 项以上无证据技能会被降权。',
  },
  projects: {
    title: '把项目写成「可验证」',
    detail: '项目分 40% 看个人贡献与可验证性：补上你的角色、量化结果（用户数/QPS/耗时）、GitHub 或上线链接，三项齐了该项即满。',
  },
  major: {
    title: '补跨专业证据',
    detail: '专业不对口时，辅修/双学位、相关课程、证书都能补；对口专业无需额外操作。',
  },
};

function weakest(dim: DimensionResult): { label: string; score: number } | null {
  if (dim.subScores.length === 0) return null;
  return dim.subScores.reduce((acc, cur) => (cur.score < acc.score ? cur : acc));
}

export function buildSuggestions(dimensions: DimensionResult[]): Suggestion[] {
  const items = dimensions
    .map((dim) => {
      const target = dim.status === 'missing' ? 75 : 100;
      const potentialGain = roundTo(Math.max(0, (target - dim.score) * dim.weight) / 100, 1);
      const advice = ADVICE[dim.key] ?? { title: dim.label, detail: '' };
      const weak = weakest(dim);
      return {
        dimension: dim.key,
        title: advice.title,
        detail: weak
          ? `${advice.detail}（当前最弱子项：${weak.label} ${roundTo(weak.score, 1)} 分）`
          : advice.detail,
        potentialGain,
      };
    })
    .filter((s) => s.potentialGain > 0.5)
    .sort((a, b) => b.potentialGain - a.potentialGain);

  return items.slice(0, 3);
}
