/**
 * 本地服务（scripts/serve.ts）的接口测试。
 *
 * 核心断言：HTTP 层不能改变评分结果 —— /api/score 的返回必须与直接调用
 * scoreResume() 完全一致；内核源码必须被转译成浏览器可执行的 JS。
 */

import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ROOT, startServer, type ServerHandle } from '../scripts/serve.ts';
import { RULE_VERSION } from '../lib/scoring/config.ts';
import { scoreResume } from '../lib/scoring/index.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

let handle: ServerHandle;
let base = '';
let profile: ResumeProfile;

before(async () => {
  handle = await startServer({ port: 0 });
  base = handle.url.replace(/\/$/, '');
  profile = JSON.parse(await readFile(resolve(ROOT, 'tests/fixtures/resume-basic.json'), 'utf8')) as ResumeProfile;
});

after(async () => {
  await handle.close();
});

describe('serve: 健康检查', () => {
  test('GET /api/health 返回规则版本与端口', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; ruleVersion: string; port: number };
    assert.equal(body.ok, true);
    assert.equal(body.ruleVersion, RULE_VERSION);
    assert.equal(body.port, handle.port);
  });
});

describe('serve: /api/score 与内核同源', () => {
  test('HTTP 返回的分数与直接调用 scoreResume 一致', async () => {
    const res = await fetch(`${base}/api/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(profile),
    });
    assert.equal(res.status, 200);

    const body = (await res.json()) as { ok: boolean; report: ReturnType<typeof scoreResume> };
    assert.equal(body.ok, true);

    const direct = scoreResume(profile);
    assert.equal(body.report.total, direct.total);
    assert.equal(body.report.displayTotal, direct.displayTotal);
    assert.deepEqual(body.report.grade, direct.grade);
    assert.deepEqual(
      body.report.dimensions.map((dim) => [dim.key, dim.score, dim.status]),
      direct.dimensions.map((dim) => [dim.key, dim.score, dim.status]),
    );
  });

  test('缺 education → 400', async () => {
    const res = await fetch(`${base}/api/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ targetRole: 'back_end' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.match(body.error, /education/);
  });

  test('非法 JSON → 400', async () => {
    const res = await fetch(`${base}/api/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{ not json',
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.match(body.error, /JSON/);
  });

  test('数组作为请求体 → 400', async () => {
    const res = await fetch(`${base}/api/score`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[]',
    });
    assert.equal(res.status, 400);
  });
});

describe('serve: 静态资源', () => {
  test('GET / 返回页面', async () => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/html/);
    const html = await res.text();
    assert.match(html, /简历评分/);
    assert.match(html, /app\.js/);
  });

  test('页面用 <base href="/web/"> 解析相对资源（否则 /app.js 会 404）', async () => {
    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /<base href="\/web\/"/);

    // 页面在 / 提供，但资源都在 /web/ 下：这两个地址必须是 200。
    const app = await fetch(`${base}/web/app.js`);
    assert.equal(app.status, 200);
    assert.match(app.headers.get('content-type') ?? '', /text\/javascript/);

    const css = await fetch(`${base}/web/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type') ?? '', /text\/css/);

    // 没有 <base> 时会请求这两个地址，服务端刻意不提供（它们在 web/ 下，不在根）。
    assert.equal((await fetch(`${base}/app.js`)).status, 404);
  });

  test('内核 .ts 被转译成 JS（不含 interface / export type）', async () => {
    const res = await fetch(`${base}/lib/scoring/index.ts`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/javascript/);

    const code = await res.text();
    assert.match(code, /export function scoreResume/);
    assert.doesNotMatch(code, /export type /);
    assert.doesNotMatch(code, /\binterface\s+\w+\s*\{/);
  });

  test('页面依赖的模块都能取到，且同样是 JS', async () => {
    for (const path of [
      '/web/app.js',
      '/web/styles.css',
      '/lib/scoring/config.ts',
      '/lib/scoring/education.ts',
      '/data/schools.ts',
      '/data/role-requirements.ts',
      '/data/major-map.ts',
    ]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, `${path} 应该可访问`);
      if (path.endsWith('.ts')) {
        const code = await res.text();
        assert.doesNotMatch(code, /export type /, `${path} 不应残留 TS 类型`);
      }
    }
  });

  test('数据 JSON 以 application/json 返回', async () => {
    const res = await fetch(`${base}/data/golden-cases.json`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    const body = (await res.json()) as { version: string };
    assert.equal(body.version, RULE_VERSION);
  });
});

describe('serve: 越权与错误路径', () => {
  test('超出白名单目录 → 404', async () => {
    for (const path of ['/package.json', '/scripts/serve.ts', '/tests/serve.test.ts', '/nope.html']) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 404, `${path} 应该 404`);
    }
  });

  test('路径穿越被拒绝（规范化后 404 / 编码后 403）', async () => {
    // WHATWG URL 会把 %2e%2e 规范化成 ..，于是变成 /package.json → 不在白名单
    const normalized = await fetch(`${base}/web/%2e%2e/package.json`);
    assert.equal(normalized.status, 404);

    // 编码后的斜杠不会被 URL 规范化，直接进到磁盘路径解析 → 被隐藏段检查拦住
    const encoded = await fetch(`${base}/web/%2e%2e%2fpackage.json`);
    assert.equal(encoded.status, 403);
  });

  test('隐藏文件 → 403', async () => {
    const res = await fetch(`${base}/web/.env`);
    assert.equal(res.status, 403);
  });

  test('不支持的方法 → 405', async () => {
    const res = await fetch(`${base}/api/health`, { method: 'DELETE' });
    assert.equal(res.status, 405);
  });
});

describe('serve: 端口回退', () => {
  test('端口被占用时顺延到下一个端口', async () => {
    const first = handle;
    const second = await startServer({ port: first.port });
    try {
      assert.notEqual(second.port, first.port);
      const res = await fetch(`${second.url}api/health`);
      assert.equal(res.status, 200);
    } finally {
      await second.close();
    }
  });
});

describe('serve: POST /api/parse-pdf', () => {
  /** 拼一份最小的、带文字层的 PDF（内容是英文，单字节字体，不需要 ToUnicode） */
  function buildTextPdf(lines: string[]): Uint8Array {
    const content = lines
      .map((line, index) => `BT /F1 12 Tf 72 ${700 - index * 20} Td (${line}) Tj ET`)
      .join('\n');
    const objects = [
      { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      {
        num: 3,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
      },
      {
        num: 4,
        body: `<< /Length ${Buffer.from(content, 'latin1').byteLength} >>\nstream\n${content}\nendstream`,
      },
      { num: 5, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    ];
    let out = '%PDF-1.4\n';
    for (const object of objects) out += `${object.num} 0 obj\n${object.body}\nendobj\n`;
    out += 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';
    return new Uint8Array(Buffer.from(out, 'latin1'));
  }

  function postPdf(body: Uint8Array, contentType = 'application/pdf') {
    return fetch(`${base}/api/parse-pdf`, {
      method: 'POST',
      headers: { 'content-type': contentType },
      body,
    });
  }

  test('返回页数、正文与识别到的字段', async () => {
    const res = await postPdf(
      buildTextPdf([
        '2022.09-2026.06 Nanjing University Major: Software Engineering',
        'GPA: 3.6 / 4.0',
        'Skills: Python, MySQL, Git, Linux, Docker',
      ]),
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      ok: boolean;
      parse: { pageCount: number; hasTextLayer: boolean; text: string; fields: Record<string, unknown>; hits: unknown[]; notes: string[] };
    };
    assert.equal(body.ok, true);
    assert.equal(body.parse.pageCount, 1);
    assert.equal(body.parse.hasTextLayer, true);
    assert.match(body.parse.text, /Nanjing University/);
    assert.ok(Array.isArray(body.parse.hits));
    assert.ok(Array.isArray(body.parse.notes));
  });

  test('不是 application/pdf → 415', async () => {
    const res = await postPdf(buildTextPdf(['hello']), 'application/json');
    assert.equal(res.status, 415);
  });

  test('空文件 → 400', async () => {
    const res = await postPdf(new Uint8Array());
    assert.equal(res.status, 400);
  });

  test('不是 PDF 的二进制 → 400 并说明原因', async () => {
    const res = await postPdf(new Uint8Array(Buffer.from('not a pdf at all', 'utf8')));
    assert.equal(res.status, 400);
    const body = (await res.json()) as { ok: boolean; error: string };
    assert.equal(body.ok, false);
    assert.ok(body.error.length > 0);
  });

  test('图片版 PDF（没有文字层）→ 422 并提示是扫描件', async () => {
    const objects = [
      { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
      { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
      {
        num: 3,
        body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 6 0 R >>',
      },
      {
        num: 4,
        body: '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /DeviceGray /Length 1 >>\nstream\n\u0000\nendstream',
      },
      {
        num: 6,
        body: '<< /Length 26 >>\nstream\nq 595 0 0 842 0 0 cm /Im1 Do Q\nendstream',
      },
    ];
    let out = '%PDF-1.4\n';
    for (const object of objects) out += `${object.num} 0 obj\n${object.body}\nendobj\n`;
    out += 'trailer\n<< /Root 1 0 R >>\n%%EOF\n';

    const res = await postPdf(new Uint8Array(Buffer.from(out, 'latin1')));
    assert.equal(res.status, 422);
    const body = (await res.json()) as { error: string };
    assert.match(body.error, /文字层|扫描件/);
  });
});

