/**
 * Node 端的 PDF 抽取入口：把 node:zlib 的解压能力注入给 lib/parse/pdf.ts。
 *
 * 浏览器端不要 import 这个文件（会把 node:zlib 拖进去，静态版也刻意不打包它）；
 * 浏览器请用 web/pdf-browser.js 里的 extractPdfTextInBrowser()。
 */

import { inflateRawSync, inflateSync } from 'node:zlib';
import { extractPdfText as extractWith } from './pdf.ts';
import type { InflateFn, PdfExtractOptions, PdfExtractResult } from './pdf.ts';

const inflate: InflateFn = (data, raw) => new Uint8Array(raw ? inflateRawSync(data) : inflateSync(data));

/** 用法与旧版完全一致：`extractPdfText(buf)`，buf 可以是 Buffer（它是 Uint8Array 子类） */
export function extractPdfText(buffer: Uint8Array, options: PdfExtractOptions = {}): PdfExtractResult {
  return extractWith(buffer, { inflate, ...options });
}

export { listCompressedStreams } from './pdf.ts';
export type { InflateFn, PdfExtractOptions, PdfExtractResult, PdfTextItem } from './pdf.ts';
