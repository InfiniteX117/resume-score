/**
 * 静态版本地预览：把 `npm run build` 生成的 dist/ 当纯静态站点伺服。
 * 和 scripts/serve.ts 的区别：这里没有任何 API（/api/score、/api/parse-pdf 都不存在），
 * 用来验证「部署到 GitHub Pages 之后是不是真的能用」。
 *
 * 用法：node scripts/serve-static.ts [--port 5179]
 */

import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const DEFAULT_PORT = 5179;
const MAX_PORT_TRIES = 20;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

/** 把 URL 路径映射到 dist 里的文件；越界一律 null */
function resolveFile(urlPath) {
  const pathname = decodeURIComponent(urlPath.split('?')[0]?.split('#')[0] ?? '/');
  const segments = pathname.split('/').filter((part) => part !== '' && part !== '.');

  if (pathname.endsWith('/') || segments.length === 0) {
    const index = join(ROOT, 'index.html');
    return existsSync(index) ? index : null;
  }

  const full = join(ROOT, ...segments);
  const inside = full === ROOT || full.startsWith(ROOT + sep);
  if (!inside) return null;
  if (!existsSync(full)) return null;
  if (statSync(full).isDirectory()) return null;
  return full;
}

/**
 * 起一个只读静态服务器。
 * @param {{ port?: number, host?: string }} [options]
 */
export function startStaticServer(options = {}) {
  const host = options.host ?? '127.0.0.1';
  const startPort = options.port ?? DEFAULT_PORT;

  const handler = (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD' });
      response.end('405 Method Not Allowed');
      return;
    }

    const file = resolveFile(request.url ?? '/');
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('404 Not Found');
      return;
    }

    const body = readFileSync(file);
    response.writeHead(200, {
      'content-type': MIME[extname(file)] ?? 'application/octet-stream',
      'content-length': body.byteLength,
      'cache-control': 'no-cache',
    });
    response.end(request.method === 'HEAD' ? undefined : body);
  };

  return new Promise((resolvePromise, rejectPromise) => {
    let port = startPort;
    let tries = 0;

    const attempt = () => {
      const server = createServer(handler);
      server.once('error', (error) => {
        const code = error.code;
        if ((code === 'EADDRINUSE' || code === 'EACCES') && tries < MAX_PORT_TRIES) {
          tries += 1;
          port += 1;
          attempt();
          return;
        }
        rejectPromise(error);
      });
      server.listen(port, host, () => {
        const address = server.address();
        const actual = typeof address === 'object' && address ? address.port : port;
        resolvePromise({
          server,
          port: actual,
          url: `http://${host}:${actual}/`,
          close: () => new Promise((done) => server.close(() => done(undefined))),
        });
      });
    };

    attempt();
  });
}

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--port');
  const port = index >= 0 ? Number(args[index + 1]) : undefined;

  if (!existsSync(join(ROOT, 'index.html'))) {
    console.error('还没有 dist/index.html：先跑 `npm run build`');
    process.exitCode = 1;
    return;
  }

  const instance = await startStaticServer(port ? { port } : {});
  console.log(`静态版预览：${instance.url}`);
  console.log('（这里没有任何后端 API，PDF 解析在浏览器里完成）');

  const shutdown = () => {
    void instance.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  void main();
}
