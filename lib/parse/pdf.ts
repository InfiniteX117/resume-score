/**
 * 极简 PDF 文字层抽取 —— 零依赖，纯 JS（不 import 任何 node: 模块）。
 *
 * 解压能力是注入的：Node 端用 lib/parse/pdf-node.ts 绑定 node:zlib；
 * 浏览器端先用 lib/parse/pdf-browser 里的 listCompressedStreams() + DecompressionStream()
 * 把所有内容流预解压成一张缓存表，再把缓存传进来，核心逻辑保持同步。
 *
 * 目标不是做通用 PDF 库，而是把「Word / WPS 导出的简历 PDF」里的文字按阅读顺序取出来，
 * 交给 lib/parse/resume-fields.ts 抽字段。因此刻意只做三件事：
 *   1. 扫描 `N 0 obj ... endobj`（含 /ObjStm 对象流），解 FlateDecode 内容流；
 *   2. 按每页的 /Resources /Font 找字体，读它的 /ToUnicode CMap 把 CID 还原成 Unicode；
 *   3. 解释 BT/ET/Td/TD/Tm/T* /Tj/TJ/'/" 这些排版操作，按 y 坐标重排成行。
 *
 * 明确不做：不渲染、不 OCR、不处理加密 PDF（会返回 hasTextLayer=false + 警告）。
 * 扫描件（只有 /Subtype /Image 没有文字操作）会被识别成「没有文字层」，由上层提示用户。
 */

/** 同步解压实现：raw=true 表示去掉 zlib 头（Deflate raw） */
export type InflateFn = (data: Uint8Array, raw: boolean) => Uint8Array;

export interface PdfExtractOptions {
  /** Node 端传 node:zlib 的 inflateSync / inflateRawSync 包装 */
  inflate?: InflateFn;
  /** 浏览器端预解压结果：key 是内容流在文件里的字节偏移 */
  inflateCache?: Map<number, Uint8Array>;
}

export interface PdfTextItem {
  page: number;
  x: number;
  y: number;
  text: string;
}

export interface PdfExtractResult {
  pageCount: number;
  /** 按阅读顺序（页 → y 从大到小 → x 从小到大）拼好的纯文本 */
  text: string;
  items: PdfTextItem[];
  /** 有没有抽取到可用的文字（false 基本等同「扫描件 / 加密 / 字体无 ToUnicode」） */
  hasTextLayer: boolean;
  /** 无法完整解析时的说明，交给上层提示，不抛异常 */
  warnings: string[];
}

interface RawObject {
  num: number;
  dict: string;
  stream: Uint8Array | null;
  /** 内容流在文件里的起始字节偏移，浏览器端预解压缓存用它当 key */
  streamOffset: number;
}

interface FontInfo {
  cmap: Map<number, string> | null;
  /** Type0 / Identity-H 是 2 字节编码，简单字体是 1 字节 */
  codeBytes: number;
}

const OBJ_HEADER = /(\d+)\s+(\d+)\s+obj\b/g;
const WS = new Set([' ', '\n', '\r', '\t', '\f', '\0']);

function isWhitespace(ch: string): boolean {
  return WS.has(ch);
}

/** 把一个字节区间按 latin1（每个字节一个字符）解成字符串，分块避免参数过多 */
function latin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let out = '';
  const CHUNK = 0x4000;
  for (let index = start; index < end; index += CHUNK) {
    out += String.fromCharCode(...bytes.subarray(index, Math.min(index + CHUNK, end)));
  }
  return out;
}

/** 取出一个对象里 `obj` 之后、`endstream`/`endobj` 之前的部分 */
function splitObject(
  body: string,
  buffer: Uint8Array,
  bodyStart: number,
): { dict: string; stream: Uint8Array | null; streamOffset: number } {
  const streamIndex = body.indexOf('stream');
  if (streamIndex < 0) return { dict: body, stream: null, streamOffset: -1 };

  const dict = body.slice(0, streamIndex);
  let start = streamIndex + 'stream'.length;
  if (body[start] === '\r') start += 1;
  if (body[start] === '\n') start += 1;

  const end = body.indexOf('endstream', start);
  if (end < 0) return { dict, stream: null, streamOffset: -1 };

  let stop = end;
  // 去掉 `endstream` 前那个 EOL（PDF 规范允许 \r\n / \n / \r）
  if (buffer[bodyStart + stop - 1] === 0x0a) stop -= 1;
  if (buffer[bodyStart + stop - 1] === 0x0d) stop -= 1;

  const from = bodyStart + start;
  return { dict, stream: buffer.subarray(from, bodyStart + stop), streamOffset: from };
}

function parseObjects(buffer: Uint8Array): Map<number, RawObject> {
  const text = latin1(buffer);
  const objects = new Map<number, RawObject>();
  OBJ_HEADER.lastIndex = 0;

  let match = OBJ_HEADER.exec(text);
  while (match !== null) {
    const num = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const end = text.indexOf('endobj', bodyStart);
    if (end > bodyStart) {
      const { dict, stream, streamOffset } = splitObject(text.slice(bodyStart, end), buffer, bodyStart);
      objects.set(num, { num, dict, stream, streamOffset });
    }
    match = OBJ_HEADER.exec(text);
  }
  return objects;
}

function hasFilter(object: RawObject, name: string): boolean {
  return object.dict.includes(name);
}

function decodeStream(object: RawObject, warnings: string[], options: PdfExtractOptions): Uint8Array | null {
  if (!object.stream) return null;
  const flate = hasFilter(object, 'FlateDecode');
  if (!flate) {
    if (hasFilter(object, 'DCTDecode') || hasFilter(object, 'JPXDecode') || hasFilter(object, 'CCITTFaxDecode')) {
      return null;
    }
    return object.stream;
  }

  const cached = options.inflateCache?.get(object.streamOffset);
  if (cached) return cached;

  if (!options.inflate) {
    warnings.push('当前环境没有 PDF 解压能力（Node 用 node:zlib，浏览器用 DecompressionStream）');
    return null;
  }

  try {
    return options.inflate(object.stream, false);
  } catch {
    try {
      return options.inflate(object.stream, true);
    } catch {
      warnings.push('有内容流解压失败（可能是加密或不常见的压缩方式）');
      return null;
    }
  }
}

/**
 * 列出所有需要解压的内容流（浏览器端用 DecompressionStream 预解压用）。
 * 注意：只扫「原始 obj 头」能看到的流；/ObjStm 里的流随后由核心自己用缓存解开。
 */
export function listCompressedStreams(buffer: Uint8Array): Array<{ key: number; data: Uint8Array }> {
  const objects = parseObjects(buffer);
  const list: Array<{ key: number; data: Uint8Array }> = [];
  for (const object of objects.values()) {
    if (!object.stream) continue;
    if (!/FlateDecode/.test(object.dict)) continue;
    list.push({ key: object.streamOffset, data: object.stream });
  }
  return list;
}

/** /ObjStm 里的对象没有 obj/endobj 头，得先摊平才能找到本该在里面的 Page / Font 字典 */
function expandObjectStreams(
  objects: Map<number, RawObject>,
  warnings: string[],
  options: PdfExtractOptions,
): void {
  for (const object of [...objects.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(object.dict)) continue;
    const data = decodeStream(object, warnings, options);
    if (!data) continue;

    const first = Number(/\/First\s+(\d+)/.exec(object.dict)?.[1] ?? '0');
    const count = Number(/\/N\s+(\d+)/.exec(object.dict)?.[1] ?? '0');
    if (!Number.isFinite(first) || !Number.isFinite(count) || count <= 0) continue;

    const header = latin1(data, 0, first)
      .trim()
      .split(/\s+/)
      .map((part) => Number(part));

    for (let index = 0; index < count; index += 1) {
      const num = header[index * 2];
      const offset = header[index * 2 + 1];
      const nextOffset = header[index * 2 + 3];
      if (num === undefined || offset === undefined) continue;
      const from = first + offset;
      const to = nextOffset === undefined ? data.length : first + nextOffset;
      if (to <= from || from >= data.length) continue;
      objects.set(num, { num, dict: latin1(data, from, to), stream: null, streamOffset: -1 });
    }
  }
}

/** `/Key 12 0 R` → 12 */
function dictRef(dict: string, key: string): number | null {
  const match = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** `/Key [1 0 R 2 0 R]` → [1, 2] */
function dictRefArray(dict: string, key: string): number[] {
  const match = new RegExp(`/${key}\\s*\\[([^\\]]*)\\]`).exec(dict);
  if (!match?.[1]) return [];
  return [...match[1].matchAll(/(\d+)\s+\d+\s+R/g)]
    .map((item) => Number(item[1]))
    .filter((num) => Number.isFinite(num));
}

/** `/Key << ... >>` 的内联字典（简化的括号配对） */
function dictInline(dict: string, key: string): string | null {
  const start = dict.indexOf(`/${key}`);
  if (start < 0) return null;
  const open = dict.indexOf('<<', start);
  if (open < 0) return null;
  let depth = 0;
  for (let index = open; index < dict.length - 1; index += 1) {
    const pair = dict.slice(index, index + 2);
    if (pair === '<<') {
      depth += 1;
      index += 1;
      continue;
    }
    if (pair === '>>') {
      depth -= 1;
      index += 1;
      if (depth === 0) return dict.slice(open, index + 1);
    }
  }
  return null;
}

function hexToUnicode(hex: string): string {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  let out = '';
  for (let index = 0; index + 3 < clean.length + 1; index += 4) {
    const code = Number.parseInt(clean.slice(index, index + 4), 16);
    if (!Number.isFinite(code)) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/** 解析 ToUnicode CMap 里的 bfchar / bfrange */
function parseToUnicodeCMap(source: string): Map<number, string> {
  const map = new Map<number, string>();

  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    const body = block[1] ?? '';
    for (const pair of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = pair[1];
      const dst = pair[2];
      if (src === undefined || dst === undefined) continue;
      map.set(Number.parseInt(src, 16), hexToUnicode(dst));
    }
  }

  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = block[1] ?? '';
    // 形式一：<lo> <hi> <dst>（目标码连续递增）
    for (const range of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const lo = Number.parseInt(range[1] ?? '', 16);
      const hi = Number.parseInt(range[2] ?? '', 16);
      const dst = range[3] ?? '';
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 0x4000) continue;
      const baseHex = dst.replace(/[^0-9a-fA-F]/g, '');
      const base = Number.parseInt(baseHex, 16);
      const width = baseHex.length;
      for (let code = lo; code <= hi; code += 1) {
        const mapped = base + (code - lo);
        map.set(code, hexToUnicode(mapped.toString(16).padStart(width, '0')));
      }
    }
    // 形式二：<lo> <hi> [<d1> <d2> ...]（逐项列出）
    for (const range of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g)) {
      const lo = Number.parseInt(range[1] ?? '', 16);
      if (!Number.isFinite(lo)) continue;
      const targets = [...(range[3] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)].map((item) => item[1] ?? '');
      targets.forEach((target, offset) => {
        map.set(lo + offset, hexToUnicode(target));
      });
    }
  }

  return map;
}

function resolveObject(objects: Map<number, RawObject>, dict: string, key: string): RawObject | null {
  const inline = dictInline(dict, key);
  if (inline) return { num: -1, dict: inline, stream: null, streamOffset: -1 };
  const ref = dictRef(dict, key);
  if (ref === null) return null;
  return objects.get(ref) ?? null;
}

function fontInfo(
  objects: Map<number, RawObject>,
  fontNum: number,
  warnings: string[],
  options: PdfExtractOptions,
): FontInfo {
  const font = objects.get(fontNum);
  if (!font) return { cmap: null, codeBytes: 1 };

  const isType0 = /\/Subtype\s*\/Type0/.test(font.dict) || /Identity-[HV]/.test(font.dict);
  const codeBytes = isType0 ? 2 : 1;

  const toUnicode = resolveObject(objects, font.dict, 'ToUnicode');
  if (!toUnicode) return { cmap: null, codeBytes };

  const data = decodeStream(toUnicode, warnings, options);
  if (!data) return { cmap: null, codeBytes };

  return { cmap: parseToUnicodeCMap(latin1(data)), codeBytes };
}

/** 提取某一页的「资源名 → 字体」映射（/F1 → FontInfo） */
function pageFonts(
  objects: Map<number, RawObject>,
  pageDict: string,
  warnings: string[],
  options: PdfExtractOptions,
): Map<string, FontInfo> {
  const fonts = new Map<string, FontInfo>();

  const resources = resolveObject(objects, pageDict, 'Resources');
  const resourceDict = resources?.dict ?? dictInline(pageDict, 'Resources');
  if (!resourceDict) return fonts;

  const fontDictObject = resolveObject(objects, resourceDict, 'Font');
  const fontDict = fontDictObject?.dict ?? dictInline(resourceDict, 'Font');
  if (!fontDict) return fonts;

  for (const match of fontDict.matchAll(/\/([A-Za-z0-9#+._-]+)\s+(\d+)\s+\d+\s+R/g)) {
    const name = match[1];
    const num = Number(match[2]);
    if (name === undefined || !Number.isFinite(num)) continue;
    fonts.set(name, fontInfo(objects, num, warnings, options));
  }
  return fonts;
}

/** 页对象按 /Kids 树排序；树读不出来时按对象号排（够用） */
function orderedPages(objects: Map<number, RawObject>): Array<{ num: number; dict: string }> {
  const pages: Array<{ num: number; dict: string }> = [];

  const root = [...objects.values()].find((object) => /\/Type\s*\/Pages\b/.test(object.dict) && !/\/Parent\s+\d+\s+\d+\s+R/.test(object.dict));
  const walk = (num: number, depth: number): void => {
    if (depth > 32) return;
    const object = objects.get(num);
    if (!object) return;
    if (/\/Type\s*\/Pages\b/.test(object.dict)) {
      for (const kid of dictRefArray(object.dict, 'Kids')) walk(kid, depth + 1);
      return;
    }
    if (/\/Type\s*\/Page\b/.test(object.dict)) pages.push({ num: object.num, dict: object.dict });
  };

  if (root) walk(root.num, 0);
  if (pages.length === 0) {
    for (const object of objects.values()) {
      if (/\/Type\s*\/Page\b/.test(object.dict) && !/\/Type\s*\/Pages\b/.test(object.dict)) {
        pages.push({ num: object.num, dict: object.dict });
      }
    }
    pages.sort((left, right) => left.num - right.num);
  }
  return pages;
}

function pageContent(
  objects: Map<number, RawObject>,
  pageDict: string,
  warnings: string[],
  options: PdfExtractOptions,
): string {
  const chunks: string[] = [];

  // /Contents 有三种写法：单个 `7 0 R`、内联数组 `[7 0 R 30 0 R]`、指向数组对象的 `7 0 R`。
  // 注意别用 dictInline()：`/Contents 7 0 R /Resources <<...>>` 里紧跟着的 `<<` 是 Resources，
  // 拿错会去解图片流（曾经的 bug：整页一个字都抽不出来）。
  const inlineArray = /\/Contents\s*\[([^\]]*)\]/.exec(pageDict);
  const numbers: number[] = [];

  if (inlineArray?.[1]) {
    for (const item of inlineArray[1].matchAll(/(\d+)\s+\d+\s+R/g)) numbers.push(Number(item[1]));
  } else {
    const single = dictRef(pageDict, 'Contents');
    if (single !== null) {
      const target = objects.get(single);
      // 间接数组对象：7 0 obj [8 0 R 9 0 R] endobj
      if (target && target.dict.trim().startsWith('[')) {
        for (const item of target.dict.matchAll(/(\d+)\s+\d+\s+R/g)) numbers.push(Number(item[1]));
      } else {
        numbers.push(single);
      }
    }
  }

  for (const num of numbers) {
    const object = objects.get(num);
    if (!object) continue;
    const data = decodeStream(object, warnings, options);
    if (data) chunks.push(latin1(data));
  }
  return chunks.join('\n');
}

function decodeCid(bytes: number[], font: FontInfo): string {
  let out = '';
  if (font.codeBytes === 2) {
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      const code = ((bytes[index] ?? 0) << 8) | (bytes[index + 1] ?? 0);
      // Identity-H 的 CID 只有通过 ToUnicode 才能还原成字；没有映射就留空，不瞎猜
      out += font.cmap?.get(code) ?? '';
    }
    return out;
  }
  for (const byte of bytes) {
    const mapped = font.cmap?.get(byte);
    out += mapped ?? String.fromCharCode(byte);
  }
  return out;
}

interface Token {
  kind: 'number' | 'string' | 'array' | 'name' | 'op';
  value: string;
  numbers: number[];
  array: Token[];
}

const isDelimiter = (ch: string): boolean => '()<>[]{}/%'.includes(ch);

function tokenizeContent(source: string): Token[] {
  const tokens: Token[] = [];
  let index = 0;

  const readString = (): Token => {
    // 进来时 source[index] === '('
    index += 1;
    const bytes: number[] = [];
    let depth = 1;
    while (index < source.length && depth > 0) {
      const ch = source[index] ?? '';
      if (ch === '\\') {
        const next = source[index + 1] ?? '';
        index += 2;
        if (next === 'n') bytes.push(0x0a);
        else if (next === 'r') bytes.push(0x0d);
        else if (next === 't') bytes.push(0x09);
        else if (next === 'b') bytes.push(0x08);
        else if (next === 'f') bytes.push(0x0c);
        else if (next === '\n') {
          /* 行连续，吞掉 */
        } else if (next >= '0' && next <= '7') {
          let octal = next;
          while (octal.length < 3 && source[index] !== undefined && source[index] >= '0' && source[index] <= '7') {
            octal += source[index] ?? '';
            index += 1;
          }
          bytes.push(Number.parseInt(octal, 8) & 0xff);
        } else bytes.push(next.charCodeAt(0) & 0xff);
        continue;
      }
      if (ch === '(') {
        depth += 1;
        bytes.push(0x28);
        index += 1;
        continue;
      }
      if (ch === ')') {
        depth -= 1;
        index += 1;
        if (depth === 0) break;
        bytes.push(0x29);
        continue;
      }
      bytes.push(ch.charCodeAt(0) & 0xff);
      index += 1;
    }
    return { kind: 'string', value: '', numbers: bytes, array: [] };
  };

  const readHex = (): Token => {
    index += 1;
    const start = index;
    while (index < source.length && source[index] !== '>') index += 1;
    const hex = source.slice(start, index).replace(/[^0-9a-fA-F]/g, '');
    index += 1;
    const padded = hex.length % 2 === 0 ? hex : `${hex}0`;
    const bytes: number[] = [];
    for (let cursor = 0; cursor + 1 < padded.length; cursor += 2) {
      bytes.push(Number.parseInt(padded.slice(cursor, cursor + 2), 16));
    }
    return { kind: 'string', value: '', numbers: bytes, array: [] };
  };

  const readArray = (): Token => {
    index += 1;
    const items: Token[] = [];
    while (index < source.length) {
      const ch = source[index] ?? '';
      if (ch === ']') {
        index += 1;
        break;
      }
      if (isWhitespace(ch)) {
        index += 1;
        continue;
      }
      if (ch === '(') items.push(readString());
      else if (ch === '<' && source[index + 1] === '<') {
        // 内联字典，跳过（内容流里的 BDC 属性）
        const close = source.indexOf('>>', index);
        index = close < 0 ? source.length : close + 2;
      } else if (ch === '<') items.push(readHex());
      else if (ch === '/') {
        index += 1;
        const start = index;
        while (index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? '')) index += 1;
        items.push({ kind: 'name', value: source.slice(start, index), numbers: [], array: [] });
      } else {
        const start = index;
        while (index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? '')) index += 1;
        const raw = source.slice(start, index);
        if (raw !== '') {
          const num = Number(raw);
          items.push({ kind: Number.isFinite(num) ? 'number' : 'op', value: raw, numbers: Number.isFinite(num) ? [num] : [], array: [] });
        } else index += 1;
      }
    }
    return { kind: 'array', value: '', numbers: [], array: items };
  };

  while (index < source.length) {
    const ch = source[index] ?? '';
    if (isWhitespace(ch)) {
      index += 1;
      continue;
    }
    if (ch === '%') {
      while (index < source.length && source[index] !== '\n') index += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push(readString());
      continue;
    }
    if (ch === '<') {
      if (source[index + 1] === '<') {
        const close = source.indexOf('>>', index);
        index = close < 0 ? source.length : close + 2;
        continue;
      }
      tokens.push(readHex());
      continue;
    }
    if (ch === '[') {
      tokens.push(readArray());
      continue;
    }
    if (ch === '/') {
      index += 1;
      const start = index;
      while (index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? '')) index += 1;
      tokens.push({ kind: 'name', value: source.slice(start, index), numbers: [], array: [] });
      continue;
    }
    if (ch === ']' || ch === '>' || ch === ')' || ch === '{' || ch === '}') {
      index += 1;
      continue;
    }
    const start = index;
    while (index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? '')) index += 1;
    const raw = source.slice(start, index);
    if (raw === '') {
      index += 1;
      continue;
    }
    const num = Number(raw);
    tokens.push({ kind: Number.isFinite(num) ? 'number' : 'op', value: raw, numbers: Number.isFinite(num) ? [num] : [], array: [] });
  }

  return tokens;
}

/** PDF 变换矩阵 [a b c d e f]：点 (x,y) → (a·x + c·y + e, b·x + d·y + f) */
type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

function multiply(left: Matrix, right: Matrix): Matrix {
  return [
    left[0] * right[0] + left[1] * right[2],
    left[0] * right[1] + left[1] * right[3],
    left[2] * right[0] + left[3] * right[2],
    left[2] * right[1] + left[3] * right[3],
    left[4] * right[0] + left[5] * right[2] + right[4],
    left[4] * right[1] + left[5] * right[3] + right[5],
  ];
}

/** 先在文本空间平移，再叠加到当前文本矩阵上（PDF 的 Td 语义） */
function translateInTextSpace(matrix: Matrix, tx: number, ty: number): Matrix {
  return multiply([1, 0, 0, 1, tx, ty], matrix);
}

/**
 * 解释一页内容流，产出带位置的文字片段。
 *
 * 必须真的算矩阵：WPS/Word 导出的简历常写成
 *   `0.05 0 0 -0.05 50.759 58.97 Tm <045A>Tj 451.188 0 TD ...`
 * 即每个字一个 Tm、字间距靠 TD 平移，而 TD 的位移处在 0.05 缩放的文本空间里
 * （451.188 × 0.05 ≈ 22.6pt）。早期把 TD 的数值直接当页码坐标累加，
 * 结果整行字符互相穿插（「关 F封 l键 a装 s…」），这是踩过的坑。
 */
function extractPageItems(
  page: number,
  content: string,
  fonts: Map<string, FontInfo>,
): PdfTextItem[] {
  const items: PdfTextItem[] = [];
  const stack: Token[] = [];
  const ctmStack: Matrix[] = [];

  let ctm: Matrix = IDENTITY;
  let textMatrix: Matrix = IDENTITY;
  let font: FontInfo = { cmap: null, codeBytes: 1 };
  let leading = 12;

  const devicePoint = (): { x: number; y: number } => {
    const combined = multiply(textMatrix, ctm);
    return { x: combined[4], y: combined[5] };
  };

  const emit = (text: string): void => {
    if (text === '') return;
    const point = devicePoint();
    items.push({ page, x: point.x, y: point.y, text });
  };

  const lastNumbers = (): number[] => stack.at(-1)?.numbers ?? [];

  for (const token of tokenizeContent(content)) {
    if (token.kind !== 'op') {
      stack.push(token);
      continue;
    }

    const op = token.value;
    if (op === 'q') {
      ctmStack.push(ctm);
    } else if (op === 'Q') {
      ctm = ctmStack.pop() ?? ctm;
    } else if (op === 'cm') {
      const values = stack.slice(-6).flatMap((item) => item.numbers);
      if (values.length === 6) {
        ctm = multiply(values as Matrix, ctm);
      }
    } else if (op === 'Tf') {
      const nameToken = stack.at(-2);
      if (nameToken?.kind === 'name') font = fonts.get(nameToken.value) ?? { cmap: null, codeBytes: 1 };
    } else if (op === 'Td' || op === 'TD') {
      const ty = lastNumbers()[0];
      const tx = stack.at(-2)?.numbers[0];
      if (op === 'TD' && ty !== undefined) leading = -ty;
      textMatrix = translateInTextSpace(textMatrix, tx ?? 0, ty ?? 0);
    } else if (op === 'Tm') {
      const values = stack.slice(-6).flatMap((item) => item.numbers);
      if (values.length === 6) textMatrix = values as Matrix;
      leading = 12;
    } else if (op === 'T*') {
      textMatrix = translateInTextSpace(textMatrix, 0, -leading);
    } else if (op === 'TL') {
      const value = lastNumbers()[0];
      if (value !== undefined) leading = value;
    } else if (op === 'Tj') {
      const stringToken = [...stack].reverse().find((item) => item.kind === 'string');
      if (stringToken) emit(decodeCid(stringToken.numbers, font));
    } else if (op === "'") {
      textMatrix = translateInTextSpace(textMatrix, 0, -leading);
      const stringToken = [...stack].reverse().find((item) => item.kind === 'string');
      if (stringToken) emit(decodeCid(stringToken.numbers, font));
    } else if (op === '"') {
      textMatrix = translateInTextSpace(textMatrix, 0, -leading);
      const stringToken = [...stack].reverse().find((item) => item.kind === 'string');
      if (stringToken) emit(decodeCid(stringToken.numbers, font));
    } else if (op === 'TJ') {
      const arrayToken = [...stack].reverse().find((item) => item.kind === 'array');
      if (arrayToken) {
        let text = '';
        for (const element of arrayToken.array) {
          if (element.kind === 'string') text += decodeCid(element.numbers, font);
          else if (element.kind === 'number' && (element.numbers[0] ?? 0) <= -180) text += ' ';
        }
        emit(text);
      }
    } else if (op === 'BT') {
      textMatrix = IDENTITY;
    }

    stack.length = 0;
  }

  return items;
}

/**
 * WPS/Word 把每个拉丁字母单独画一次，按坐标拼行就会得到 `P y t h o n`、`2 0 0 4 . 1 2`。
 * 这里把「连续的单字母/单数字」以及 `‑ . /` 这类连接符收拢成一个词，中文相邻的直接相贴。
 */
function tightJoin(line: string): string {
  const tokens = line.split(/\s+/).filter((token) => token !== '');
  const isSingleAlnum = (token: string): boolean => /^[A-Za-z0-9]$/.test(token);
  const isJoiner = (token: string): boolean => token.length === 1 && '‑–—-/.'.includes(token);

  const out: string[] = [];
  let word: string | null = null;

  for (const token of tokens) {
    if (isSingleAlnum(token)) {
      word = word === null ? token : word + token;
      continue;
    }
    if (word !== null) {
      if (isJoiner(token)) {
        word += token;
        continue;
      }
      // 下一个词以字母/数字开头（如 `n进行后端开发`）说明字母串还没结束；中文则直接相贴
      if (/^[A-Za-z0-9]/.test(token)) {
        out.push(word + token);
      } else if (/^[\u3400-\u9fff]/.test(token)) {
        out.push(word + token);
      } else {
        out.push(word, token);
      }
      word = null;
      continue;
    }
    if (out.length > 0 && isJoiner(token)) {
      out[out.length - 1] = `${out[out.length - 1] ?? ''}${token}`;
      continue;
    }
    out.push(token);
  }
  if (word !== null) out.push(word);
  return out.join(' ');
}

function itemsToText(items: PdfTextItem[]): string {
  const lines: string[] = [];
  const byPage = new Map<number, PdfTextItem[]>();
  for (const item of items) {
    const list = byPage.get(item.page) ?? [];
    list.push(item);
    byPage.set(item.page, list);
  }

  for (const page of [...byPage.keys()].sort((left, right) => left - right)) {
    const list = (byPage.get(page) ?? []).slice().sort((left, right) => (right.y - left.y) || (left.x - right.x));
    let currentY: number | null = null;
    let buffer = '';
    for (const item of list) {
      const sameLine = currentY !== null && Math.abs(item.y - currentY) <= 3;
      if (!sameLine) {
        if (buffer.trim() !== '') lines.push(tightJoin(buffer.trim()));
        buffer = '';
        currentY = item.y;
      } else if (buffer !== '' && !buffer.endsWith(' ') && !/^[\u3000-\u9fff\uff00-\uffef]/.test(item.text)) {
        buffer += ' ';
      }
      buffer += item.text;
    }
    if (buffer.trim() !== '') lines.push(tightJoin(buffer.trim()));
    lines.push('');
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function extractPdfText(buffer: Uint8Array, options: PdfExtractOptions = {}): PdfExtractResult {
  const warnings: string[] = [];

  if (!(buffer instanceof Uint8Array) || latin1(buffer, 0, Math.min(5, buffer.length)) !== '%PDF-') {
    return { pageCount: 0, text: '', items: [], hasTextLayer: false, warnings: ['不是 PDF 文件（缺少 %PDF- 文件头）'] };
  }
  if (/\/Encrypt\b/.test(latin1(buffer))) {
    return { pageCount: 0, text: '', items: [], hasTextLayer: false, warnings: ['PDF 已加密，需要先去掉密码保护'] };
  }

  const objects = parseObjects(buffer);
  expandObjectStreams(objects, warnings, options);

  const pages = orderedPages(objects);
  const items: PdfTextItem[] = [];

  pages.forEach((page, index) => {
    const content = pageContent(objects, page.dict, warnings, options);
    if (content === '') return;
    const fonts = pageFonts(objects, page.dict, warnings, options);
    items.push(...extractPageItems(index + 1, content, fonts));
  });

  const text = itemsToText(items);
  const hasTextLayer = text.replace(/\s/g, '').length >= 20;

  if (!hasTextLayer) {
    warnings.push('没有抽取到文字：大概率是扫描件 / 图片版 PDF，或字体未内嵌 ToUnicode 映射');
  }

  return { pageCount: pages.length, text, items, hasTextLayer, warnings };
}

export type { FontInfo, Token };
