/**
 * PDF 文字层抽取的调试 CLI：`node scripts/parse-pdf.ts <file.pdf> [--out text.txt] [--chars 3000]`
 *
 * 用途是把「抽取质量」和「字段识别质量」分开看：这里只看文字层抽得对不对。
 * 字段抽取用 `node scripts/parse-resume.ts <file.pdf>`（那边会同时打印识别到的字段）。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { extractPdfText } from '../lib/parse/pdf-node.ts';

const args = process.argv.slice(2);
const file = args.find((arg) => !arg.startsWith('--'));

if (!file) {
  console.error('用法: node scripts/parse-pdf.ts <file.pdf> [--out text.txt] [--chars 3000]');
  process.exit(2);
}

const readOption = (name: string): string | null => {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};

const chars = Number(readOption('--chars') ?? '2000');
const outPath = readOption('--out');

let buffer: Buffer;
try {
  buffer = readFileSync(file);
} catch (error) {
  console.error(`读不到文件：${file}`, error instanceof Error ? error.message : error);
  process.exit(1);
}

const started = Date.now();
const result = extractPdfText(buffer);
const elapsed = Date.now() - started;

console.log(`文件：${basename(file)}（${(buffer.length / 1024).toFixed(1)} KB）`);
console.log(`页数：${result.pageCount}　文字层：${result.hasTextLayer ? '有' : '没有'}　片段：${result.items.length}　耗时：${elapsed}ms`);
if (result.warnings.length > 0) {
  console.log('警告：');
  for (const warning of result.warnings) console.log(`  · ${warning}`);
}
console.log(`正文长度：${result.text.length} 字符`);

if (outPath) {
  writeFileSync(outPath, result.text, 'utf8');
  console.log(`已写入：${outPath}`);
}

if (!Number.isFinite(chars) || chars <= 0) {
  // 只看统计
} else {
  console.log('\n—— 正文预览 ——');
  console.log(result.text.slice(0, chars));
}
