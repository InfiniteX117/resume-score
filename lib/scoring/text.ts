/**
 * 文本归一化与时间解析。评分内核的所有字符串匹配都先过 normalizeText，
 * 这样「Spring Boot」「springboot」「Spring  Boot」被视为同一项技能。
 */

/** 全角 → 半角，去掉空白与标点，转小写 */
export function normalizeText(input: string): string {
  if (!input) return '';
  const halfWidth = input
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ');
  return halfWidth
    .toLowerCase()
    .replace(/[\s，,。.、；;：:!！?？"'“”‘’()（）\[\]【】{}<>《》\/\\|~`@#$%^&*+=_-]/g, '');
}

/** 归一化后是否包含任一关键词 */
export function containsAny(haystack: string, needles: readonly string[]): boolean {
  const h = normalizeText(haystack);
  return needles.some((n) => h.includes(normalizeText(n)));
}

/** 文本里是否带量化数字（用于「描述有数据支撑」判断） */
export function hasQuantifiedText(texts: readonly string[]): boolean {
  return texts.some((t) => /\d/.test(t) && /[%％]|人|次|万|千|倍|ms|qps|gpa|分|\d+\s*[kKmM]/.test(t));
}

/**
 * 解析「2024-06」「2024/6」「2024.06」「2024年6月」为 { year, month }；
 * 只有年份时月份按 1 月。
 */
export function parseYearMonth(input: string | undefined): { year: number; month: number } | null {
  if (!input) return null;
  const m = input.match(/(\d{4})\D{0,2}(\d{1,2})?/);
  if (!m) return null;
  const year = Number(m[1]);
  if (!Number.isFinite(year) || year < 1950 || year > 2100) return null;
  const rawMonth = m[2] === undefined ? 1 : Number(m[2]);
  const month = rawMonth >= 1 && rawMonth <= 12 ? rawMonth : 1;
  return { year, month };
}

/** 起止时间 → 月数（含首尾月），解析失败返回 null */
export function monthsBetween(start: string | undefined, end: string | undefined): number | null {
  const a = parseYearMonth(start);
  const b = parseYearMonth(end);
  if (!a || !b) return null;
  const diff = (b.year - a.year) * 12 + (b.month - a.month) + 1;
  return diff > 0 ? diff : null;
}
