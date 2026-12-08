/**
 * 静态版构建测试：保证 dist/ 里的东西浏览器真的能加载。
 *
 * 最容易踩的坑是「TS 类型没去干净」和「导入还写着 .ts」——
 * 这两种错误在本地 `npm run dev` 下完全看不出来（服务端会帮忙转译），
 * 只有挂到 GitHub Pages 上才会白屏。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildStatic, rewriteEntryHtml, rewriteTsSpecifiers } from '../scripts/build-static.ts';

test('rewriteTsSpecifiers 只改相对的 .ts 导入', () => {
  assert.equal(rewriteTsSpecifiers("import { a } from '../lib/x.ts';"), "import { a } from '../lib/x.js';");
  assert.equal(rewriteTsSpecifiers("import { b } from './b.ts';"), "import { b } from './b.js';");
  assert.equal(rewriteTsSpecifiers("const c = await import('./c.ts');"), "const c = await import('./c.js');");
  assert.equal(rewriteTsSpecifiers("import './side.ts';"), "import './side.js';");
  // 非相对、非 .ts 的一律不动
  assert.equal(rewriteTsSpecifiers("import { readFile } from 'node:fs';"), "import { readFile } from 'node:fs';");
  assert.equal(rewriteTsSpecifiers("import { d } from './d.js';"), "import { d } from './d.js';");
});

test('静态版入口页带「静态构建」标记，页面据此跳过 POST /api/parse-pdf', () => {
  const html = rewriteEntryHtml('<html><head><base href="/web/" /></head><body></body></html>');
  assert.ok(html.includes('<base href="./web/" />'), 'base 应该改成相对路径');
  assert.ok(html.includes('name="resume-score-build" content="static"'), '缺少静态构建标记');
  assert.ok(html.includes('</head>'), 'head 被破坏了');
  // 没有 base 的页面也要能打标记
  assert.ok(rewriteEntryHtml('<html></html>').includes('</html>'));
});

test('静态版产物：纯 JS、路径齐全、不打包 Node 专用模块', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'resume-score-dist-'));
  try {
    const result = buildStatic({ outDir });
    assert.ok(result.files.length > 20, `文件太少：${result.files.length}`);

    // 入口页与页面资源
    const index = readFileSync(join(outDir, 'index.html'), 'utf8');
    assert.ok(index.includes('<base href="./web/" />'), 'index.html 的 base 应该指向 ./web/');
    assert.ok(index.includes('name="resume-score-build" content="static"'), 'index.html 缺少静态构建标记');
    // web/index.html 是给本地服务端用的入口页，静态包里只保留根目录那一份
    assert.ok(!existsSync(join(outDir, 'web/index.html')), '静态包不该重复生成 web/index.html');
    for (const file of ['web/app.js', 'web/styles.css', 'web/report-html.js', 'web/archive.js', 'web/pdf-browser.js']) {
      assert.ok(existsSync(join(outDir, file)), `缺少 ${file}`);
    }
    assert.ok(existsSync(join(outDir, '.nojekyll')), '缺 .nojekyll');

    // 页面脚本里不能再有 .ts 导入，指向的内核文件必须存在
    const app = readFileSync(join(outDir, 'web/app.js'), 'utf8');
    assert.ok(!app.includes(".ts'"), 'app.js 里还有 .ts 导入');
    assert.ok(app.includes("'../lib/scoring/index.js'"), 'app.js 没有指向编译后的内核');
    assert.ok(existsSync(join(outDir, 'lib/scoring/index.js')));
    assert.ok(existsSync(join(outDir, 'lib/parse/pdf.js')), '浏览器用的 pdf 核心应该被打包');
    assert.ok(existsSync(join(outDir, 'lib/parse/resume-fields.js')));

    // Node 专用模块不能进静态包（否则浏览器解析到 node:zlib 会直接崩）
    assert.ok(!existsSync(join(outDir, 'lib/parse/pdf-node.js')), 'pdf-node.ts 不应该被打包');

    // 编译后的内核不能残留 TS 语法
    for (const file of ['lib/scoring/index.js', 'lib/parse/pdf.js', 'lib/parse/resume-fields.js', 'data/schools.js']) {
      const code = readFileSync(join(outDir, file), 'utf8');
      assert.ok(!/\bexport type\b/.test(code), `${file} 还留着 export type`);
      assert.ok(!/\binterface\s+[A-Z]/.test(code), `${file} 还留着 interface`);
      assert.ok(!/:\s*(string|number|boolean|Uint8Array)\b\s*[,;)=]/.test(code), `${file} 还留着类型标注`);
    }

    // 数据层要能把院校库带过去
    const schools = readFileSync(join(outDir, 'data/schools.js'), 'utf8');
    assert.ok(schools.includes('安徽工业大学'), '院校库没被完整复制');
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
