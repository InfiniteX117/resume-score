/**
 * 零依赖 PDF 文字层抽取器的回归测试。
 *
 * 这里不依赖任何外部 PDF：测试自己拼出最小的 PDF 结构，
 * 这样既能覆盖「未压缩流」也能覆盖「Flate 压缩流」「Identity-H + ToUnicode」这些分支。
 * 真实简历（本机桌面那份）作为可选的冒烟用例，文件不在就跳过。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

import { extractPdfText } from '../lib/parse/pdf-node.ts';

interface PdfObject {
  num: number;
  body: string;
}

/** 拼一个不带 xref 的 PDF（解析器按 `N 0 obj` 扫描，不需要交叉引用表） */
function buildPdf(objects: PdfObject[]): Buffer {
  let out = '%PDF-1.4\n';
  for (const object of objects) out += `${object.num} 0 obj\n${object.body}\nendobj\n`;
  out += 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
  return Buffer.from(out, 'latin1');
}

function streamBody(extraDict: string, data: Buffer): string {
  return `<< ${extraDict} /Length ${data.byteLength} >>\nstream\n${data.toString('latin1')}\nendstream`;
}

const CATALOG: PdfObject = { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' };

function pageObject(contentsRef: string, fontDict: string): PdfObject {
  return {
    num: 3,
    body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << ${fontDict} >> >> /Contents ${contentsRef} >>`,
  };
}

const PAGES: PdfObject = { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' };
const HELVETICA: PdfObject = { num: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' };

const TO_UNICODE = `
/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CMapName /Test-H def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
2 beginbfchar
<0001> <5B89>
<0002> <5FBD>
<0003> <5DE5>
<0004> <4E1A>
<0005> <5927>
<0006> <5B66>
endbfchar
endcmap
end
end
`;

const CJK_FONT: PdfObject = {
  num: 6,
  body: '<< /Type /Font /Subtype /Type0 /BaseFont /SimSun /Encoding /Identity-H /ToUnicode 7 0 R >>',
};

const CJK_CMAP: PdfObject = { num: 7, body: streamBody('', Buffer.from(TO_UNICODE, 'latin1')) };

test('能抽出未压缩内容流里的英文文本，并保持从上到下的阅读顺序', () => {
  const content = 'BT /F1 12 Tf 72 700 Td (Hello Resume) Tj ET\nBT /F1 12 Tf 72 680 Td (Second Line) Tj ET';
  const result = extractPdfText(
    buildPdf([
      CATALOG,
      PAGES,
      pageObject('4 0 R', '/F1 5 0 R'),
      { num: 4, body: streamBody('', Buffer.from(content, 'latin1')) },
      HELVETICA,
    ]),
  );

  assert.equal(result.pageCount, 1);
  assert.equal(result.hasTextLayer, true);
  assert.match(result.text, /Hello Resume/);
  assert.match(result.text, /Second Line/);
  // 700 在 680 之上，应该先出现
  assert.ok(result.text.indexOf('Hello Resume') < result.text.indexOf('Second Line'));
  assert.ok(result.items.length >= 2);
});

test('能解压 FlateDecode 内容流', () => {
  const content = 'BT /F1 12 Tf 72 700 Td (Compressed Line With Enough Characters) Tj ET';
  const compressed = deflateSync(Buffer.from(content, 'latin1'));
  const result = extractPdfText(
    buildPdf([
      CATALOG,
      PAGES,
      pageObject('4 0 R', '/F1 5 0 R'),
      { num: 4, body: streamBody('/Filter /FlateDecode', compressed) },
      HELVETICA,
    ]),
  );

  assert.equal(result.hasTextLayer, true);
  assert.match(result.text, /Compressed Line With Enough Characters/);
  assert.equal(result.warnings.length, 0);
});

test('Identity-H + ToUnicode 的中文能还原成汉字', () => {
  const content = 'BT /F2 12 Tf 72 640 Td <000100020003000400050006> Tj ET';
  const result = extractPdfText(
    buildPdf([
      CATALOG,
      PAGES,
      pageObject('4 0 R', '/F2 6 0 R'),
      { num: 4, body: streamBody('', Buffer.from(content, 'latin1')) },
      CJK_FONT,
      CJK_CMAP,
    ]),
  );

  // 只有 6 个字，够不上「有文字层」的字数门槛，但字必须还原正确
  assert.equal(result.text.trim(), '安徽工业大学');
  assert.equal(result.items.length, 1);
});

test('数组形式的 Contents（多段内容流）会按顺序拼接', () => {
  const first = 'BT /F1 12 Tf 72 700 Td (Part One Content Line Here) Tj ET';
  const second = 'BT /F1 12 Tf 72 680 Td (Part Two Content Line Here) Tj ET';
  const result = extractPdfText(
    buildPdf([
      CATALOG,
      PAGES,
      pageObject('[4 0 R 8 0 R]', '/F1 5 0 R'),
      { num: 4, body: streamBody('', Buffer.from(first, 'latin1')) },
      { num: 8, body: streamBody('', Buffer.from(second, 'latin1')) },
      HELVETICA,
    ]),
  );

  assert.equal(result.hasTextLayer, true);
  assert.match(result.text, /Part One Content Line Here/);
  assert.match(result.text, /Part Two Content Line Here/);
});

test('只有图片、没有文字层的 PDF 会被标记为 hasTextLayer=false', () => {
  const pageWithImage: PdfObject = {
    num: 3,
    body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 9 0 R >>',
  };
  const result = extractPdfText(
    buildPdf([
      CATALOG,
      PAGES,
      pageWithImage,
      { num: 4, body: streamBody('/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray', Buffer.from([0])) },
      { num: 9, body: streamBody('', Buffer.from('q 595 0 0 842 0 0 cm /Im1 Do Q', 'latin1')) },
    ]),
  );

  assert.equal(result.hasTextLayer, false);
  assert.equal(result.pageCount, 1);
});

test('完全不认识的内容不会抛异常，只报告没有文字层', () => {
  const result = extractPdfText(Buffer.from('这不是 PDF，只是一段随便的文本', 'utf8'));
  assert.equal(result.hasTextLayer, false);
  assert.equal(result.pageCount, 0);
});

test('真实简历 PDF 的冒烟测试（用环境变量指定文件，没指定就跳过）', (t) => {
  // 不想把某份真实简历放进仓库，所以路径从环境变量取：
  //   RESUME_SAMPLE_PDF="D:\简历.pdf" npm test
  const file = process.env.RESUME_SAMPLE_PDF;
  if (!file || !existsSync(file)) {
    t.skip('未设置 RESUME_SAMPLE_PDF（或文件不存在），跳过真实 PDF 冒烟测试');
    return;
  }

  const result = extractPdfText(readFileSync(file));
  assert.ok(result.pageCount >= 1, '页数至少 1');
  assert.equal(result.hasTextLayer, true);
  assert.ok(result.text.length > 500, `正文太短：${result.text.length}`);
  assert.match(result.text, /大学|学院|学校/, '正文里应该能读到校名');
});
