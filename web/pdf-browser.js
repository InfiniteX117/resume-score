/**
 * 浏览器端的 PDF 文字抽取（静态版用，没有后端 /api/parse-pdf 时的后备路径）。
 *
 * 思路：核心 lib/parse/pdf.ts 是纯 JS、同步的，只缺「解 FlateDecode」这一件事。
 * 浏览器有 DecompressionStream（异步），所以先把所有内容流一次性解压成缓存表，
 * 再把缓存传进核心 —— 核心照常同步跑，不用改成 async。
 */

import { extractPdfText, listCompressedStreams } from '../lib/parse/pdf.ts';

async function inflateBytes(data, format) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream(format));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/** @param {Uint8Array|ArrayBuffer} input */
export async function extractPdfTextInBrowser(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (typeof DecompressionStream !== 'function') {
    return {
      pageCount: 0,
      text: '',
      items: [],
      hasTextLayer: false,
      warnings: ['当前浏览器不支持 DecompressionStream，无法在本地解压 PDF：请换用较新的 Chrome / Edge'],
    };
  }

  const cache = new Map();
  for (const { key, data } of listCompressedStreams(bytes)) {
    if (cache.has(key)) continue;
    try {
      cache.set(key, await inflateBytes(data, 'deflate'));
    } catch {
      try {
        cache.set(key, await inflateBytes(data, 'deflate-raw'));
      } catch {
        // 交给核心去报「有内容流解压失败」
      }
    }
  }

  return extractPdfText(bytes, { inflateCache: cache });
}
