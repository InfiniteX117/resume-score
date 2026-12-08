const OBJ_HEADER = /(\d+)\s+(\d+)\s+obj\b/g;
const WS = new Set([
    ' ',
    '\n',
    '\r',
    '\t',
    '\f',
    '\0'
]);
function isWhitespace(ch) {
    return WS.has(ch);
}
function latin1(bytes, start = 0, end = bytes.length) {
    let out = '';
    const CHUNK = 0x4000;
    for(let index = start; index < end; index += CHUNK){
        out += String.fromCharCode(...bytes.subarray(index, Math.min(index + CHUNK, end)));
    }
    return out;
}
function splitObject(body, buffer, bodyStart) {
    const streamIndex = body.indexOf('stream');
    if (streamIndex < 0) return {
        dict: body,
        stream: null,
        streamOffset: -1
    };
    const dict = body.slice(0, streamIndex);
    let start = streamIndex + 'stream'.length;
    if (body[start] === '\r') start += 1;
    if (body[start] === '\n') start += 1;
    const end = body.indexOf('endstream', start);
    if (end < 0) return {
        dict,
        stream: null,
        streamOffset: -1
    };
    let stop = end;
    if (buffer[bodyStart + stop - 1] === 0x0a) stop -= 1;
    if (buffer[bodyStart + stop - 1] === 0x0d) stop -= 1;
    const from = bodyStart + start;
    return {
        dict,
        stream: buffer.subarray(from, bodyStart + stop),
        streamOffset: from
    };
}
function parseObjects(buffer) {
    const text = latin1(buffer);
    const objects = new Map();
    OBJ_HEADER.lastIndex = 0;
    let match = OBJ_HEADER.exec(text);
    while(match !== null){
        const num = Number(match[1]);
        const bodyStart = match.index + match[0].length;
        const end = text.indexOf('endobj', bodyStart);
        if (end > bodyStart) {
            const { dict, stream, streamOffset } = splitObject(text.slice(bodyStart, end), buffer, bodyStart);
            objects.set(num, {
                num,
                dict,
                stream,
                streamOffset
            });
        }
        match = OBJ_HEADER.exec(text);
    }
    return objects;
}
function hasFilter(object, name) {
    return object.dict.includes(name);
}
function decodeStream(object, warnings, options) {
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
    } catch  {
        try {
            return options.inflate(object.stream, true);
        } catch  {
            warnings.push('有内容流解压失败（可能是加密或不常见的压缩方式）');
            return null;
        }
    }
}
export function listCompressedStreams(buffer) {
    const objects = parseObjects(buffer);
    const list = [];
    for (const object of objects.values()){
        if (!object.stream) continue;
        if (!/FlateDecode/.test(object.dict)) continue;
        list.push({
            key: object.streamOffset,
            data: object.stream
        });
    }
    return list;
}
function expandObjectStreams(objects, warnings, options) {
    for (const object of [
        ...objects.values()
    ]){
        if (!/\/Type\s*\/ObjStm/.test(object.dict)) continue;
        const data = decodeStream(object, warnings, options);
        if (!data) continue;
        const first = Number(/\/First\s+(\d+)/.exec(object.dict)?.[1] ?? '0');
        const count = Number(/\/N\s+(\d+)/.exec(object.dict)?.[1] ?? '0');
        if (!Number.isFinite(first) || !Number.isFinite(count) || count <= 0) continue;
        const header = latin1(data, 0, first).trim().split(/\s+/).map((part)=>Number(part));
        for(let index = 0; index < count; index += 1){
            const num = header[index * 2];
            const offset = header[index * 2 + 1];
            const nextOffset = header[index * 2 + 3];
            if (num === undefined || offset === undefined) continue;
            const from = first + offset;
            const to = nextOffset === undefined ? data.length : first + nextOffset;
            if (to <= from || from >= data.length) continue;
            objects.set(num, {
                num,
                dict: latin1(data, from, to),
                stream: null,
                streamOffset: -1
            });
        }
    }
}
function dictRef(dict, key) {
    const match = new RegExp(`/${key}\\s+(\\d+)\\s+\\d+\\s+R`).exec(dict);
    return match?.[1] === undefined ? null : Number(match[1]);
}
function dictRefArray(dict, key) {
    const match = new RegExp(`/${key}\\s*\\[([^\\]]*)\\]`).exec(dict);
    if (!match?.[1]) return [];
    return [
        ...match[1].matchAll(/(\d+)\s+\d+\s+R/g)
    ].map((item)=>Number(item[1])).filter((num)=>Number.isFinite(num));
}
function dictInline(dict, key) {
    const start = dict.indexOf(`/${key}`);
    if (start < 0) return null;
    const open = dict.indexOf('<<', start);
    if (open < 0) return null;
    let depth = 0;
    for(let index = open; index < dict.length - 1; index += 1){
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
function hexToUnicode(hex) {
    const clean = hex.replace(/[^0-9a-fA-F]/g, '');
    let out = '';
    for(let index = 0; index + 3 < clean.length + 1; index += 4){
        const code = Number.parseInt(clean.slice(index, index + 4), 16);
        if (!Number.isFinite(code)) break;
        out += String.fromCharCode(code);
    }
    return out;
}
function parseToUnicodeCMap(source) {
    const map = new Map();
    for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)){
        const body = block[1] ?? '';
        for (const pair of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)){
            const src = pair[1];
            const dst = pair[2];
            if (src === undefined || dst === undefined) continue;
            map.set(Number.parseInt(src, 16), hexToUnicode(dst));
        }
    }
    for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)){
        const body = block[1] ?? '';
        for (const range of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)){
            const lo = Number.parseInt(range[1] ?? '', 16);
            const hi = Number.parseInt(range[2] ?? '', 16);
            const dst = range[3] ?? '';
            if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo || hi - lo > 0x4000) continue;
            const baseHex = dst.replace(/[^0-9a-fA-F]/g, '');
            const base = Number.parseInt(baseHex, 16);
            const width = baseHex.length;
            for(let code = lo; code <= hi; code += 1){
                const mapped = base + (code - lo);
                map.set(code, hexToUnicode(mapped.toString(16).padStart(width, '0')));
            }
        }
        for (const range of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g)){
            const lo = Number.parseInt(range[1] ?? '', 16);
            if (!Number.isFinite(lo)) continue;
            const targets = [
                ...(range[3] ?? '').matchAll(/<([0-9a-fA-F]+)>/g)
            ].map((item)=>item[1] ?? '');
            targets.forEach((target, offset)=>{
                map.set(lo + offset, hexToUnicode(target));
            });
        }
    }
    return map;
}
function resolveObject(objects, dict, key) {
    const inline = dictInline(dict, key);
    if (inline) return {
        num: -1,
        dict: inline,
        stream: null,
        streamOffset: -1
    };
    const ref = dictRef(dict, key);
    if (ref === null) return null;
    return objects.get(ref) ?? null;
}
function fontInfo(objects, fontNum, warnings, options) {
    const font = objects.get(fontNum);
    if (!font) return {
        cmap: null,
        codeBytes: 1
    };
    const isType0 = /\/Subtype\s*\/Type0/.test(font.dict) || /Identity-[HV]/.test(font.dict);
    const codeBytes = isType0 ? 2 : 1;
    const toUnicode = resolveObject(objects, font.dict, 'ToUnicode');
    if (!toUnicode) return {
        cmap: null,
        codeBytes
    };
    const data = decodeStream(toUnicode, warnings, options);
    if (!data) return {
        cmap: null,
        codeBytes
    };
    return {
        cmap: parseToUnicodeCMap(latin1(data)),
        codeBytes
    };
}
function pageFonts(objects, pageDict, warnings, options) {
    const fonts = new Map();
    const resources = resolveObject(objects, pageDict, 'Resources');
    const resourceDict = resources?.dict ?? dictInline(pageDict, 'Resources');
    if (!resourceDict) return fonts;
    const fontDictObject = resolveObject(objects, resourceDict, 'Font');
    const fontDict = fontDictObject?.dict ?? dictInline(resourceDict, 'Font');
    if (!fontDict) return fonts;
    for (const match of fontDict.matchAll(/\/([A-Za-z0-9#+._-]+)\s+(\d+)\s+\d+\s+R/g)){
        const name = match[1];
        const num = Number(match[2]);
        if (name === undefined || !Number.isFinite(num)) continue;
        fonts.set(name, fontInfo(objects, num, warnings, options));
    }
    return fonts;
}
function orderedPages(objects) {
    const pages = [];
    const root = [
        ...objects.values()
    ].find((object)=>/\/Type\s*\/Pages\b/.test(object.dict) && !/\/Parent\s+\d+\s+\d+\s+R/.test(object.dict));
    const walk = (num, depth)=>{
        if (depth > 32) return;
        const object = objects.get(num);
        if (!object) return;
        if (/\/Type\s*\/Pages\b/.test(object.dict)) {
            for (const kid of dictRefArray(object.dict, 'Kids'))walk(kid, depth + 1);
            return;
        }
        if (/\/Type\s*\/Page\b/.test(object.dict)) pages.push({
            num: object.num,
            dict: object.dict
        });
    };
    if (root) walk(root.num, 0);
    if (pages.length === 0) {
        for (const object of objects.values()){
            if (/\/Type\s*\/Page\b/.test(object.dict) && !/\/Type\s*\/Pages\b/.test(object.dict)) {
                pages.push({
                    num: object.num,
                    dict: object.dict
                });
            }
        }
        pages.sort((left, right)=>left.num - right.num);
    }
    return pages;
}
function pageContent(objects, pageDict, warnings, options) {
    const chunks = [];
    const inlineArray = /\/Contents\s*\[([^\]]*)\]/.exec(pageDict);
    const numbers = [];
    if (inlineArray?.[1]) {
        for (const item of inlineArray[1].matchAll(/(\d+)\s+\d+\s+R/g))numbers.push(Number(item[1]));
    } else {
        const single = dictRef(pageDict, 'Contents');
        if (single !== null) {
            const target = objects.get(single);
            if (target && target.dict.trim().startsWith('[')) {
                for (const item of target.dict.matchAll(/(\d+)\s+\d+\s+R/g))numbers.push(Number(item[1]));
            } else {
                numbers.push(single);
            }
        }
    }
    for (const num of numbers){
        const object = objects.get(num);
        if (!object) continue;
        const data = decodeStream(object, warnings, options);
        if (data) chunks.push(latin1(data));
    }
    return chunks.join('\n');
}
function decodeCid(bytes, font) {
    let out = '';
    if (font.codeBytes === 2) {
        for(let index = 0; index + 1 < bytes.length; index += 2){
            const code = (bytes[index] ?? 0) << 8 | (bytes[index + 1] ?? 0);
            out += font.cmap?.get(code) ?? '';
        }
        return out;
    }
    for (const byte of bytes){
        const mapped = font.cmap?.get(byte);
        out += mapped ?? String.fromCharCode(byte);
    }
    return out;
}
const isDelimiter = (ch)=>'()<>[]{}/%'.includes(ch);
function tokenizeContent(source) {
    const tokens = [];
    let index = 0;
    const readString = ()=>{
        index += 1;
        const bytes = [];
        let depth = 1;
        while(index < source.length && depth > 0){
            const ch = source[index] ?? '';
            if (ch === '\\') {
                const next = source[index + 1] ?? '';
                index += 2;
                if (next === 'n') bytes.push(0x0a);
                else if (next === 'r') bytes.push(0x0d);
                else if (next === 't') bytes.push(0x09);
                else if (next === 'b') bytes.push(0x08);
                else if (next === 'f') bytes.push(0x0c);
                else if (next === '\n') {} else if (next >= '0' && next <= '7') {
                    let octal = next;
                    while(octal.length < 3 && source[index] !== undefined && source[index] >= '0' && source[index] <= '7'){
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
        return {
            kind: 'string',
            value: '',
            numbers: bytes,
            array: []
        };
    };
    const readHex = ()=>{
        index += 1;
        const start = index;
        while(index < source.length && source[index] !== '>')index += 1;
        const hex = source.slice(start, index).replace(/[^0-9a-fA-F]/g, '');
        index += 1;
        const padded = hex.length % 2 === 0 ? hex : `${hex}0`;
        const bytes = [];
        for(let cursor = 0; cursor + 1 < padded.length; cursor += 2){
            bytes.push(Number.parseInt(padded.slice(cursor, cursor + 2), 16));
        }
        return {
            kind: 'string',
            value: '',
            numbers: bytes,
            array: []
        };
    };
    const readArray = ()=>{
        index += 1;
        const items = [];
        while(index < source.length){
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
                const close = source.indexOf('>>', index);
                index = close < 0 ? source.length : close + 2;
            } else if (ch === '<') items.push(readHex());
            else if (ch === '/') {
                index += 1;
                const start = index;
                while(index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? ''))index += 1;
                items.push({
                    kind: 'name',
                    value: source.slice(start, index),
                    numbers: [],
                    array: []
                });
            } else {
                const start = index;
                while(index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? ''))index += 1;
                const raw = source.slice(start, index);
                if (raw !== '') {
                    const num = Number(raw);
                    items.push({
                        kind: Number.isFinite(num) ? 'number' : 'op',
                        value: raw,
                        numbers: Number.isFinite(num) ? [
                            num
                        ] : [],
                        array: []
                    });
                } else index += 1;
            }
        }
        return {
            kind: 'array',
            value: '',
            numbers: [],
            array: items
        };
    };
    while(index < source.length){
        const ch = source[index] ?? '';
        if (isWhitespace(ch)) {
            index += 1;
            continue;
        }
        if (ch === '%') {
            while(index < source.length && source[index] !== '\n')index += 1;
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
            while(index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? ''))index += 1;
            tokens.push({
                kind: 'name',
                value: source.slice(start, index),
                numbers: [],
                array: []
            });
            continue;
        }
        if (ch === ']' || ch === '>' || ch === ')' || ch === '{' || ch === '}') {
            index += 1;
            continue;
        }
        const start = index;
        while(index < source.length && !isWhitespace(source[index] ?? '') && !isDelimiter(source[index] ?? ''))index += 1;
        const raw = source.slice(start, index);
        if (raw === '') {
            index += 1;
            continue;
        }
        const num = Number(raw);
        tokens.push({
            kind: Number.isFinite(num) ? 'number' : 'op',
            value: raw,
            numbers: Number.isFinite(num) ? [
                num
            ] : [],
            array: []
        });
    }
    return tokens;
}
const IDENTITY = [
    1,
    0,
    0,
    1,
    0,
    0
];
function multiply(left, right) {
    return [
        left[0] * right[0] + left[1] * right[2],
        left[0] * right[1] + left[1] * right[3],
        left[2] * right[0] + left[3] * right[2],
        left[2] * right[1] + left[3] * right[3],
        left[4] * right[0] + left[5] * right[2] + right[4],
        left[4] * right[1] + left[5] * right[3] + right[5]
    ];
}
function translateInTextSpace(matrix, tx, ty) {
    return multiply([
        1,
        0,
        0,
        1,
        tx,
        ty
    ], matrix);
}
function extractPageItems(page, content, fonts) {
    const items = [];
    const stack = [];
    const ctmStack = [];
    let ctm = IDENTITY;
    let textMatrix = IDENTITY;
    let font = {
        cmap: null,
        codeBytes: 1
    };
    let leading = 12;
    const devicePoint = ()=>{
        const combined = multiply(textMatrix, ctm);
        return {
            x: combined[4],
            y: combined[5]
        };
    };
    const emit = (text)=>{
        if (text === '') return;
        const point = devicePoint();
        items.push({
            page,
            x: point.x,
            y: point.y,
            text
        });
    };
    const lastNumbers = ()=>stack.at(-1)?.numbers ?? [];
    for (const token of tokenizeContent(content)){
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
            const values = stack.slice(-6).flatMap((item)=>item.numbers);
            if (values.length === 6) {
                ctm = multiply(values, ctm);
            }
        } else if (op === 'Tf') {
            const nameToken = stack.at(-2);
            if (nameToken?.kind === 'name') font = fonts.get(nameToken.value) ?? {
                cmap: null,
                codeBytes: 1
            };
        } else if (op === 'Td' || op === 'TD') {
            const ty = lastNumbers()[0];
            const tx = stack.at(-2)?.numbers[0];
            if (op === 'TD' && ty !== undefined) leading = -ty;
            textMatrix = translateInTextSpace(textMatrix, tx ?? 0, ty ?? 0);
        } else if (op === 'Tm') {
            const values = stack.slice(-6).flatMap((item)=>item.numbers);
            if (values.length === 6) textMatrix = values;
            leading = 12;
        } else if (op === 'T*') {
            textMatrix = translateInTextSpace(textMatrix, 0, -leading);
        } else if (op === 'TL') {
            const value = lastNumbers()[0];
            if (value !== undefined) leading = value;
        } else if (op === 'Tj') {
            const stringToken = [
                ...stack
            ].reverse().find((item)=>item.kind === 'string');
            if (stringToken) emit(decodeCid(stringToken.numbers, font));
        } else if (op === "'") {
            textMatrix = translateInTextSpace(textMatrix, 0, -leading);
            const stringToken = [
                ...stack
            ].reverse().find((item)=>item.kind === 'string');
            if (stringToken) emit(decodeCid(stringToken.numbers, font));
        } else if (op === '"') {
            textMatrix = translateInTextSpace(textMatrix, 0, -leading);
            const stringToken = [
                ...stack
            ].reverse().find((item)=>item.kind === 'string');
            if (stringToken) emit(decodeCid(stringToken.numbers, font));
        } else if (op === 'TJ') {
            const arrayToken = [
                ...stack
            ].reverse().find((item)=>item.kind === 'array');
            if (arrayToken) {
                let text = '';
                for (const element of arrayToken.array){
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
function tightJoin(line) {
    const tokens = line.split(/\s+/).filter((token)=>token !== '');
    const isSingleAlnum = (token)=>/^[A-Za-z0-9]$/.test(token);
    const isJoiner = (token)=>token.length === 1 && '‑–—-/.'.includes(token);
    const out = [];
    let word = null;
    for (const token of tokens){
        if (isSingleAlnum(token)) {
            word = word === null ? token : word + token;
            continue;
        }
        if (word !== null) {
            if (isJoiner(token)) {
                word += token;
                continue;
            }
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
function itemsToText(items) {
    const lines = [];
    const byPage = new Map();
    for (const item of items){
        const list = byPage.get(item.page) ?? [];
        list.push(item);
        byPage.set(item.page, list);
    }
    for (const page of [
        ...byPage.keys()
    ].sort((left, right)=>left - right)){
        const list = (byPage.get(page) ?? []).slice().sort((left, right)=>right.y - left.y || left.x - right.x);
        let currentY = null;
        let buffer = '';
        for (const item of list){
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
export function extractPdfText(buffer, options = {}) {
    const warnings = [];
    if (!(buffer instanceof Uint8Array) || latin1(buffer, 0, Math.min(5, buffer.length)) !== '%PDF-') {
        return {
            pageCount: 0,
            text: '',
            items: [],
            hasTextLayer: false,
            warnings: [
                '不是 PDF 文件（缺少 %PDF- 文件头）'
            ]
        };
    }
    if (/\/Encrypt\b/.test(latin1(buffer))) {
        return {
            pageCount: 0,
            text: '',
            items: [],
            hasTextLayer: false,
            warnings: [
                'PDF 已加密，需要先去掉密码保护'
            ]
        };
    }
    const objects = parseObjects(buffer);
    expandObjectStreams(objects, warnings, options);
    const pages = orderedPages(objects);
    const items = [];
    pages.forEach((page, index)=>{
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
    return {
        pageCount: pages.length,
        text,
        items,
        hasTextLayer,
        warnings
    };
}
