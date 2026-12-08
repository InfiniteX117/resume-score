/**
 * 静态版构建：把 TS 内核预编译成浏览器能直接 import 的 JS，产出可以直接丢给
 * GitHub Pages 的 `dist/`（纯静态，没有任何后端）。
 *
 * 做法：
 *   1. lib/**\/*.ts、data/**\/*.ts → 用 Node 自带的 module.stripTypeScriptTypes({mode:'transform'})
 *      去掉类型，写成同名 .js（不打包、不压缩，浏览器按原生 ESM 加载）；
 *   2. 相对导入里的 `.ts` 结尾改成 `.js`（浏览器只认扩展名，且必须齐全）；
 *   3. web/ 原样复制到 dist/web/，index.html 的 `<base href="/web/">` 改成 `"./web/"`；
 *   4. 写一个 .nojekyll，避免 GitHub Pages 用 Jekyll 处理文件。
 *
 * 刻意不打包 lib/parse/pdf-node.ts：它 import 了 node:zlib，只属于 Node 端；
 * 浏览器端用 web/pdf-browser.js 的 DecompressionStream 版本。
 *
 * 用法：node scripts/build-static.ts [--out dist]
 */

import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = join(ROOT, 'dist');

/** Node 专用、不能进静态包的文件 */
const SKIP_FILES = new Set(['pdf-node.ts']);

/** 把相对导入结尾的 .ts 改成 .js；非相对（node: 之类）不动 */
export function rewriteTsSpecifiers(code) {
  return code.replace(
    /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]*?)\.ts\2/g,
    (_match, prefix, quote, specifier) => `${prefix}${quote}${specifier}.js${quote}`,
  );
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function transpileTs(source) {
  const javascript = stripTypeScriptTypes(source, { mode: 'transform' });
  return rewriteTsSpecifiers(javascript);
}

/**
 * 入口页改写：base 指向 ./web/，并在 head 里打上「静态构建」标记。
 * 页面据此跳过 POST /api/parse-pdf（静态托管通常不响应 POST，会一直挂着）。
 */
export function rewriteEntryHtml(html) {
  return html
    .replace('<base href="/web/" />', '<base href="./web/" />')
    .replace('</head>', '    <meta name="resume-score-build" content="static" />\n  </head>');
}

function emit(outDir, target, content) {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content, 'utf8');
  return { file: relative(outDir, target).replace(/\\/g, '/'), bytes: Buffer.byteLength(content) };
}

/**
 * 生成静态站。
 * @param {{ outDir?: string }} [options]
 */
export function buildStatic(options = {}) {
  const outDir = options.outDir ? resolve(options.outDir) : DEFAULT_OUT;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const written = [];

  // 1) TS 内核与数据
  for (const dir of ['lib', 'data']) {
    for (const file of walk(join(ROOT, dir))) {
      if (!file.endsWith('.ts')) continue;
      if (SKIP_FILES.has(basename(file))) continue;
      const target = join(outDir, relative(ROOT, file).replace(/\.ts$/, '.js'));
      written.push(emit(outDir, target, transpileTs(readFileSync(file, 'utf8'))));
    }
  }

  // 2) 页面
  for (const file of walk(join(ROOT, 'web'))) {
    const name = basename(file);
    const target = join(outDir, 'web', name);
    if (name.endsWith('.ts') || name.endsWith('.map')) continue;

    if (name === 'index.html') {
      // 入口页只在根目录生成一份（见下面第 3 步），web/ 下不再重复
      continue;
    }
    if (name.endsWith('.js')) {
      written.push(emit(outDir, target, rewriteTsSpecifiers(readFileSync(file, 'utf8'))));
      continue;
    }
    written.push(emit(outDir, target, readFileSync(file, 'utf8')));
  }

  // 3) 入口页 + .nojekyll
  const html = rewriteEntryHtml(readFileSync(join(ROOT, 'web', 'index.html'), 'utf8'));
  written.push(emit(outDir, join(outDir, 'index.html'), html));
  written.push(emit(outDir, join(outDir, '.nojekyll'), ''));

  const bytes = written.reduce((sum, item) => sum + item.bytes, 0);
  return { outDir, files: written, bytes };
}

function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--out');
  const outDir = index >= 0 ? args[index + 1] : undefined;
  const result = buildStatic(outDir ? { outDir } : {});

  const biggest = [...result.files].sort((left, right) => right.bytes - left.bytes).slice(0, 5);
  console.log(`静态版已经生成：${result.outDir}`);
  console.log(`共 ${result.files.length} 个文件，合计 ${(result.bytes / 1024).toFixed(1)} KB`);
  for (const item of biggest) {
    console.log(`  ${(item.bytes / 1024).toFixed(1).padStart(7)} KB  ${item.file}`);
  }
  console.log('本地预览：node scripts/serve-static.ts');
  console.log('发布：把 dist/ 的内容放到任意静态托管（GitHub Pages 用 Actions 自动完成）');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
