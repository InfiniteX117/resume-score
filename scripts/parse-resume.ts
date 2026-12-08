/**
 * 简历 PDF → 字段的调试 CLI：`node scripts/parse-resume.ts <file.pdf> [--json] [--text 2000]`
 *
 * 与网页端走完全相同的两个函数（extractPdfText + parseResumeText），
 * 用来在不动浏览器的情况下核对「同一份 PDF 会填出什么」。
 */

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { extractPdfText } from '../lib/parse/pdf-node.ts';
import { parseResumeText } from '../lib/parse/resume-fields.ts';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));
const asJson = args.includes('--json');

if (!file) {
  console.error('用法: node scripts/parse-resume.ts <file.pdf> [--json] [--text 2000]');
  process.exit(2);
}

const readOption = (name: string): string | null => {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};

const textChars = Number(readOption('--text') ?? '0');

let buffer: Buffer;
try {
  buffer = readFileSync(file);
} catch (error) {
  console.error(`读不到文件：${file}`, error instanceof Error ? error.message : error);
  process.exit(1);
}

const started = Date.now();
const pdf = extractPdfText(buffer);
const parsed = parseResumeText(pdf.text);
const elapsed = Date.now() - started;

if (asJson) {
  console.log(
    JSON.stringify(
      { file: basename(file), pageCount: pdf.pageCount, hasTextLayer: pdf.hasTextLayer, warnings: [...pdf.warnings, ...parsed.notes], fields: parsed.profile, hits: parsed.hits },
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log(`文件：${basename(file)}　页数：${pdf.pageCount}　文字层：${pdf.hasTextLayer ? '有' : '没有'}　耗时：${elapsed}ms`);
if (pdf.warnings.length > 0) {
  for (const warning of pdf.warnings) console.log(`  ! ${warning}`);
}
console.log(`正文 ${pdf.text.length} 字符`);

if (Number.isFinite(textChars) && textChars > 0) {
  console.log(`\n—— 正文前 ${textChars} 字 ——\n${pdf.text.slice(0, textChars)}\n`);
}

console.log('—— 识别到的字段 ——');
if (parsed.hits.length === 0) console.log('（没有识别到字段）');
for (const hit of parsed.hits) {
  console.log(`[${hit.confidence === 'high' ? '高' : '中'}] ${hit.label}：${hit.value}`);
  if (hit.source) console.log(`        原文：${hit.source}`);
}

if (parsed.notes.length > 0) {
  console.log('\n—— 提示 ——');
  for (const note of parsed.notes) console.log(`· ${note}`);
}

console.log('\n—— 提交给评分内核的 profile ——');
console.log(JSON.stringify(parsed.profile, null, 2));
