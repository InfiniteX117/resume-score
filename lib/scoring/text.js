export function normalizeText(input) {
    if (!input) return '';
    const halfWidth = input.replace(/[\uFF01-\uFF5E]/g, (ch)=>String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ');
    return halfWidth.toLowerCase().replace(/[\s，,。.、；;：:!！?？"'“”‘’()（）\[\]【】{}<>《》\/\\|~`@#$%^&*+=_-]/g, '');
}
export function containsAny(haystack, needles) {
    const h = normalizeText(haystack);
    return needles.some((n)=>h.includes(normalizeText(n)));
}
export function hasQuantifiedText(texts) {
    return texts.some((t)=>/\d/.test(t) && /[%％]|人|次|万|千|倍|ms|qps|gpa|分|\d+\s*[kKmM]/.test(t));
}
export function parseYearMonth(input) {
    if (!input) return null;
    const m = input.match(/(\d{4})\D{0,2}(\d{1,2})?/);
    if (!m) return null;
    const year = Number(m[1]);
    if (!Number.isFinite(year) || year < 1950 || year > 2100) return null;
    const rawMonth = m[2] === undefined ? 1 : Number(m[2]);
    const month = rawMonth >= 1 && rawMonth <= 12 ? rawMonth : 1;
    return {
        year,
        month
    };
}
export function monthsBetween(start, end) {
    const a = parseYearMonth(start);
    const b = parseYearMonth(end);
    if (!a || !b) return null;
    const diff = (b.year - a.year) * 12 + (b.month - a.month) + 1;
    return diff > 0 ? diff : null;
}
