/**
 * 本地评测页服务（P1）—— 零依赖，只用 node:http / node:fs / node:module。
 *
 * 为什么需要它：浏览器不能直接执行 TypeScript，而评分内核是唯一事实来源，
 * 不能为了页面再抄一份 JS 版规则。所以这里在请求内核源码时用
 * `module.stripTypeScriptTypes(src, { mode: 'transform' })` 现场转译成 JS 再返回，
 * 页面 import 的就是 CLI 用的同一批文件。
 *
 * 路由：
 *   GET  /                        → web/index.html
 *   GET  /web/**  /lib/**  /data/** → 静态资源（.ts 现场转译）
 *   POST /api/score               → 与 CLI 完全同源的一次评分
 *   POST /api/parse-pdf           → 收 PDF 二进制，返回文字层正文 + 规则抽出的字段
 *   GET  /api/health              → 存活探测
 */

import { stat, readFile } from 'node:fs/promises';
import { createServer as createHttpServer, type Server, type ServerResponse } from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import { extname, resolve, sep } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RULE_VERSION } from '../lib/scoring/config.ts';
import { scoreResume } from '../lib/scoring/index.ts';
import { extractPdfText } from '../lib/parse/pdf-node.ts';
import { parseResumeText } from '../lib/parse/resume-fields.ts';
import type { ResumeProfile } from '../lib/scoring/types.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '..');

const DEFAULT_PORT = 5178;
const MAX_PORT_TRIES = 20;
const MAX_BODY_BYTES = 1024 * 1024;
/** 简历 PDF 一般几百 KB，留足余量但挡住误传的大文件（比如整本作品集） */
const MAX_PDF_BYTES = 8 * 1024 * 1024;

/** 允许对外提供的前缀（web 页面、评分内核、院校与技能数据） */
const ALLOWED_TOP_DIRS = new Set(['web', 'lib', 'data']);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

interface TsCacheEntry {
  mtimeMs: number;
  code: string;
}

const tsCache = new Map<string, TsCacheEntry>();

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function sendText(res: ServerResponse, status: number, text: string, contentType = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, {
    'content-type': contentType,
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(text);
}

/** 把 URL 里的路径解析成磁盘路径，并挡住穿越与越权目录 */
function toDiskPath(pathname: string): { diskPath: string; ext: string } {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, '路径编码不合法');
  }
  if (decoded.includes('\0')) throw new HttpError(400, '路径不合法');

  const segments = decoded.split('/').filter((part) => part !== '');
  if (segments.some((part) => part.startsWith('.'))) throw new HttpError(403, '拒绝访问隐藏文件');

  const top = segments[0];
  if (top === undefined || !ALLOWED_TOP_DIRS.has(top)) {
    throw new HttpError(404, '未找到对应资源');
  }

  const diskPath = resolve(ROOT, ...segments);
  if (diskPath !== ROOT && !diskPath.startsWith(ROOT + sep)) {
    throw new HttpError(403, '拒绝访问工作目录之外的路径');
  }
  return { diskPath, ext: extname(diskPath).toLowerCase() };
}

async function readTsAsJavascript(diskPath: string): Promise<string> {
  const info = await stat(diskPath);
  const cached = tsCache.get(diskPath);
  if (cached && cached.mtimeMs === info.mtimeMs) return cached.code;

  const source = await readFile(diskPath, 'utf8');
  const code = stripTypeScriptTypes(source, { mode: 'transform' });
  tsCache.set(diskPath, { mtimeMs: info.mtimeMs, code });
  return code;
}

async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
  const { diskPath, ext } = toDiskPath(pathname);
  const contentType = MIME[ext] ?? 'application/octet-stream';

  try {
    if (ext === '.ts') {
      const code = await readTsAsJavascript(diskPath);
      sendText(res, 200, code, 'text/javascript; charset=utf-8');
      return;
    }
    const buffer = await readFile(diskPath);
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': buffer.byteLength,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(buffer);
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT' || (error as NodeJS.ErrnoException)?.code === 'EISDIR') {
      throw new HttpError(404, '未找到对应资源');
    }
    throw error;
  }
}

function readRawBody(req: import('node:http').IncomingMessage, limit = MAX_BODY_BYTES): Promise<Buffer> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > limit) {
        rejectBody(new HttpError(413, `请求体超过 ${limit} 字节`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', (error) => rejectBody(error));
  });
}

function readBody(req: import('node:http').IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > MAX_BODY_BYTES) {
        rejectBody(new HttpError(413, `请求体超过 ${MAX_BODY_BYTES} 字节`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (error) => rejectBody(error));
  });
}

export function validateProfile(value: unknown): ResumeProfile {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new HttpError(400, '请求体必须是 JSON 对象');
  }
  const education = (value as Record<string, unknown>).education;
  if (typeof education !== 'object' || education === null || Array.isArray(education)) {
    throw new HttpError(400, '缺少 education 字段（至少给 school / major / gpa 之一）');
  }
  return value as ResumeProfile;
}

async function handleScore(req: import('node:http').IncomingMessage, res: ServerResponse): Promise<void> {
  const raw = await readBody(req);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new HttpError(400, `请求体不是合法 JSON：${(error as Error).message}`);
  }
  const report = scoreResume(validateProfile(parsed));
  sendJson(res, 200, { ok: true, report });
}

/** 浏览器把 PDF 原文件直接 POST 过来（二进制），这里只在内存里过一遍，不落盘 */
async function handleParsePdf(req: import('node:http').IncomingMessage, res: ServerResponse): Promise<void> {
  const contentType = String(req.headers['content-type'] ?? '');
  if (!/application\/pdf|application\/octet-stream/i.test(contentType)) {
    throw new HttpError(415, '请以 application/pdf 提交 PDF 文件');
  }

  const buffer = await readRawBody(req, MAX_PDF_BYTES);
  if (buffer.byteLength === 0) throw new HttpError(400, '收到的是空文件');
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new HttpError(400, '这不是 PDF 文件（缺少 %PDF- 文件头），换个文件再试');
  }

  let extracted;
  try {
    extracted = extractPdfText(buffer);
  } catch (error) {
    throw new HttpError(400, `这个文件读不出内容：${(error as Error).message}`);
  }

  if (!extracted.hasTextLayer) {
    throw new HttpError(
      422,
      '这份 PDF 没有文字层（多半是扫描件或图片导出），规则引擎没有图片识别能力。可以先用 Word 打开再另存为 PDF。',
    );
  }

  const parsed = parseResumeText(extracted.text);
  sendJson(res, 200, {
    ok: true,
    parse: {
      pageCount: extracted.pageCount,
      hasTextLayer: extracted.hasTextLayer,
      charCount: extracted.text.length,
      warnings: extracted.warnings,
      text: extracted.text,
      fields: parsed.profile,
      hits: parsed.hits,
      notes: parsed.notes,
    },
  });
}

export function createServer(): Server {
  return createHttpServer((req, res) => {
    void (async () => {
      try {
        const method = req.method ?? 'GET';
        const url = new URL(req.url ?? '/', 'http://localhost');
        const pathname = url.pathname;

        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
          await serveStatic('/web/index.html', res);
          return;
        }
        if (method === 'GET' && pathname === '/api/health') {
          const address = req.socket.localPort;
          sendJson(res, 200, { ok: true, ruleVersion: RULE_VERSION, port: address ?? null });
          return;
        }
        if (method === 'POST' && pathname === '/api/score') {
          await handleScore(req, res);
          return;
        }
        if (method === 'POST' && pathname === '/api/parse-pdf') {
          await handleParsePdf(req, res);
          return;
        }
        if (method === 'GET') {
          await serveStatic(pathname, res);
          return;
        }
        throw new HttpError(405, `不支持的方法 ${method}`);
      } catch (error) {
        if (res.headersSent) {
          res.end();
          return;
        }
        if (error instanceof HttpError) {
          sendJson(res, error.status, { ok: false, error: error.message });
          return;
        }
        sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    })();
  });
}

export interface ServerHandle {
  server: Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

function listenOnce(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolveListen, rejectListen) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off('listening', onListening);
      rejectListen(error);
    };
    const onListening = () => {
      server.off('error', onError);
      const address = server.address();
      resolveListen(typeof address === 'object' && address !== null ? address.port : port);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

export async function startServer(options: { port?: number; host?: string } = {}): Promise<ServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const basePort = options.port ?? DEFAULT_PORT;
  const server = createServer();

  let port = 0;
  let lastError: unknown = null;
  const tries = basePort === 0 ? 1 : MAX_PORT_TRIES;

  for (let offset = 0; offset < tries; offset += 1) {
    try {
      port = await listenOnce(server, basePort + offset, host);
      break;
    } catch (error) {
      lastError = error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'EADDRINUSE' && code !== 'EACCES') throw error;
    }
  }

  if (port === 0) {
    throw new Error(
      `端口 ${basePort}-${basePort + tries - 1} 都被占用，无法启动：${(lastError as Error)?.message ?? '未知原因'}`,
    );
  }

  const url = `http://${host}:${port}/`;
  return {
    server,
    port,
    url,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections?.();
      }),
  };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  startServer()
    .then((handle) => {
      process.stdout.write(
        [
          '',
          '  简历评分 · 本地版已启动',
          `  ${handle.url}`,
          '',
          '  打开上面这个地址即可使用（Ctrl+C 退出）。',
          `  规则版本 ${RULE_VERSION}；页面分数与 \`npm run score\` 完全同源。`,
          '',
        ].join('\n'),
      );

      const shutdown = () => {
        process.stdout.write('\n  已停止。\n');
        void handle.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((error: unknown) => {
      process.stderr.write(`启动失败：${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
