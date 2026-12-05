import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type {
  ConnectorStatusInfo,
  ImportPdfItemResult,
} from '../shared/types.js';
import type { FoxReaderDatabase } from './database.js';

export const DEFAULT_CONNECTOR_HOST = '127.0.0.1';
export const DEFAULT_CONNECTOR_PORT = 24861;

const MAX_PDF_UPLOAD_BYTES = 200 * 1024 * 1024;
const MAX_META_HEADER_BYTES = 16 * 1024;

export interface ConnectorImportMetadata {
  fileName?: string;
  folderId?: string | null;
  title?: string;
  authors?: string;
  affiliations?: string;
  year?: number | null;
  doi?: string;
  arxivId?: string;
  venue?: string;
  sourceUrl?: string;
}

export interface ConnectorServerDeps {
  getAppVersion: () => string;
  getDataDir: () => string;
  getToken: () => string;
  getDatabase: () => FoxReaderDatabase;
  onPaperImported?: (result: ImportPdfItemResult) => void;
}

function isAllowedHostHeader(rawHost: string | undefined, activePort: number): boolean {
  if (!rawHost) return false;
  const host = rawHost.trim().toLowerCase();
  if (host === '127.0.0.1' || host === 'localhost') {
    return true;
  }
  return host === `127.0.0.1:${activePort}` || host === `localhost:${activePort}`;
}

function isAllowedExtensionOrigin(origin: string): boolean {
  return (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('edge-extension://') ||
    origin.startsWith('moz-extension://')
  );
}

function tokensEqual(provided: string, expected: string): boolean {
  const a = Buffer.from(provided.trim(), 'utf-8');
  const b = Buffer.from(expected.trim(), 'utf-8');
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function sanitizePdfFileName(raw: string | undefined): string {
  const base = path.basename((raw ?? '').trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  if (!base || base === '.' || base === '..') {
    return 'imported-paper.pdf';
  }
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

function parseMetaHeader(rawHeader: string | string[] | undefined): ConnectorImportMetadata {
  const raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!raw || typeof raw !== 'string') return {};
  if (Buffer.byteLength(raw, 'utf-8') > MAX_META_HEADER_BYTES) {
    return {};
  }
  try {
    const decoded = Buffer.from(raw.trim(), 'base64').toString('utf-8');
    const parsed = JSON.parse(decoded) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};

    const cleanStr = (v: unknown, maxLen = 500): string | undefined => {
      if (typeof v !== 'string') return undefined;
      const trimmed = v.trim();
      return trimmed.length > 0 ? trimmed.slice(0, maxLen) : undefined;
    };

    let parsedYear: number | null | undefined;
    if (typeof parsed.year === 'number' && Number.isInteger(parsed.year) && parsed.year >= 1900 && parsed.year <= 2100) {
      parsedYear = parsed.year;
    }

    return {
      fileName: cleanStr(parsed.fileName, 240),
      folderId: typeof parsed.folderId === 'string' && parsed.folderId.trim() ? parsed.folderId.trim() : null,
      title: cleanStr(parsed.title, 400),
      authors: cleanStr(parsed.authors, 400),
      affiliations: cleanStr(parsed.affiliations, 500),
      year: parsedYear,
      doi: cleanStr(parsed.doi, 200),
      arxivId: cleanStr(parsed.arxivId, 120),
      venue: cleanStr(parsed.venue, 250),
      sourceUrl: cleanStr(parsed.sourceUrl, 1000),
    };
  } catch {
    return {};
  }
}

class PayloadTooLargeError extends Error {}
class InvalidPdfMagicError extends Error {}

const PDF_MAGIC_BUF = Buffer.from('%PDF-');

async function streamPdfRequestToTempFile(
  req: http.IncomingMessage,
  tempPath: string,
): Promise<{ totalBytes: number; sha256: string }> {
  const hash = crypto.createHash('sha256');
  const state: { ws: fs.WriteStream | null; streamError: Error | null } = {
    ws: null,
    streamError: null,
  };
  let totalBytes = 0;
  const pendingHeadChunks: Buffer[] = [];
  let headLen = 0;
  let magicVerified = false;

  const ensureStream = async (): Promise<fs.WriteStream> => {
    if (state.ws) return state.ws;
    await fs.promises.mkdir(path.dirname(tempPath), { recursive: true });
    const created = fs.createWriteStream(tempPath, { highWaterMark: 256 * 1024 });
    created.on('error', (err) => {
      state.streamError = err;
    });
    state.ws = created;
    return created;
  };

  const writeChunk = async (buf: Buffer): Promise<void> => {
    const stream = await ensureStream();
    if (state.streamError) throw state.streamError;
    if (!stream.write(buf)) {
      await new Promise<void>((resolve, reject) => {
        const onDrain = () => {
          stream.off('error', onErr);
          resolve();
        };
        const onErr = (err: Error) => {
          stream.off('drain', onDrain);
          reject(err);
        };
        stream.once('drain', onDrain);
        stream.once('error', onErr);
      });
    }
  };

  const closeWriteStreamOnAbort = async (): Promise<void> => {
    const stream = state.ws;
    if (!stream) return;
    state.ws = null;
    if (stream.closed) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 500);
      stream.once('close', () => {
        clearTimeout(timer);
        resolve();
      });
      stream.destroy();
    });
  };

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) continue;
      totalBytes += buf.length;
      if (totalBytes > MAX_PDF_UPLOAD_BYTES) {
        throw new PayloadTooLargeError('PDF upload exceeds 200 MB limit.');
      }

      if (!magicVerified) {
        pendingHeadChunks.push(buf);
        headLen += buf.length;
        const combined = Buffer.concat(pendingHeadChunks, headLen);
        const inspect = combined.subarray(0, Math.min(combined.length, 1024));
        if (inspect.includes(PDF_MAGIC_BUF)) {
          magicVerified = true;
          pendingHeadChunks.length = 0;
          hash.update(combined);
          await writeChunk(combined);
        } else if (headLen >= 1024) {
          throw new InvalidPdfMagicError('抓取到的内容不是有效的 PDF 文件（可能被登录页或反爬拦截）。');
        }
        continue;
      }

      hash.update(buf);
      await writeChunk(buf);
    }

    if (totalBytes === 0 || !magicVerified) {
      throw new InvalidPdfMagicError('抓取到的内容不是有效的 PDF 文件（可能被登录页或反爬拦截）。');
    }

    const stream = state.ws;
    if (stream) {
      await new Promise<void>((resolve, reject) => {
        if (state.streamError) {
          reject(state.streamError);
          return;
        }
        stream.once('error', reject);
        stream.once('close', () => resolve());
        stream.end();
      });
    }
  } catch (err) {
    await closeWriteStreamOnAbort();
    throw err;
  }

  return {
    totalBytes,
    sha256: hash.digest('hex'),
  };
}

/**
 * Local-only Loopback HTTP bridge allowing browser extensions (Chrome MV3) to discover folders
 * and upload fetched PDF bytes into the running FoxReader instance.
 */
export class ConnectorHttpServer {
  private server: http.Server | null = null;
  private running = false;
  private boundPort = DEFAULT_CONNECTOR_PORT;
  private lastError: string | undefined;

  constructor(private readonly deps: ConnectorServerDeps) {}

  public getStatus(): ConnectorStatusInfo {
    return {
      running: this.running,
      host: DEFAULT_CONNECTOR_HOST,
      port: this.boundPort,
      token: this.deps.getToken(),
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  public async start(port = DEFAULT_CONNECTOR_PORT): Promise<ConnectorStatusInfo> {
    if (this.server && this.running) {
      return this.getStatus();
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.server = server;

    await new Promise<void>((resolve) => {
      const onError = (err: NodeJS.ErrnoException) => {
        this.running = false;
        this.boundPort = port || DEFAULT_CONNECTOR_PORT;
        this.lastError =
          err.code === 'EADDRINUSE'
            ? `本地端口 ${this.boundPort} 已被其他程序占用，浏览器插件暂时无法连接。`
            : `启动插件桥接服务失败：${err.message}`;
        server.removeListener('listening', onListening);
        resolve();
      };

      const onListening = () => {
        const addr = server.address();
        this.boundPort = typeof addr === 'object' && addr ? addr.port : port;
        this.running = true;
        this.lastError = undefined;
        server.removeListener('error', onError);
        resolve();
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, DEFAULT_CONNECTOR_HOST);
    });

    return this.getStatus();
  }

  public async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.running = false;
    if (!server) return;

    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  private sendJson(
    res: http.ServerResponse,
    statusCode: number,
    payload: Record<string, unknown>,
    allowedOrigin?: string,
  ): void {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    };
    if (allowedOrigin) {
      headers['Access-Control-Allow-Origin'] = allowedOrigin;
      headers['Vary'] = 'Origin';
    }
    res.writeHead(statusCode, headers);
    res.end(JSON.stringify(payload));
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    if (!isAllowedHostHeader(req.headers.host, this.boundPort)) {
      this.sendJson(res, 403, { ok: false, error: 'Forbidden Host header.' });
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (originHeader && !isAllowedExtensionOrigin(originHeader)) {
      this.sendJson(res, 403, { ok: false, error: 'Forbidden non-extension origin.' });
      return;
    }
    const allowedOrigin = originHeader || undefined;

    if (req.method === 'OPTIONS') {
      const headers: Record<string, string> = {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-FoxReader-Token, X-FoxReader-Meta',
        'Access-Control-Max-Age': '600',
      };
      if (allowedOrigin) {
        headers['Access-Control-Allow-Origin'] = allowedOrigin;
        headers['Vary'] = 'Origin';
      }
      res.writeHead(204, headers);
      res.end();
      return;
    }

    let pathname = '/';
    try {
      pathname = new URL(req.url ?? '/', `http://${DEFAULT_CONNECTOR_HOST}:${this.boundPort}`).pathname;
    } catch {
      this.sendJson(res, 400, { ok: false, error: 'Invalid request URL.' }, allowedOrigin);
      return;
    }

    if (req.method === 'GET' && pathname === '/api/ping') {
      this.sendJson(
        res,
        200,
        {
          ok: true,
          app: 'FoxReader',
          version: this.deps.getAppVersion(),
          port: this.boundPort,
          requiresToken: true,
        },
        allowedOrigin,
      );
      return;
    }

    const tokenHeader = typeof req.headers['x-foxreader-token'] === 'string' ? req.headers['x-foxreader-token'] : '';
    if (!tokensEqual(tokenHeader, this.deps.getToken())) {
      this.sendJson(
        res,
        401,
        { ok: false, error: '配对码无效或未配置，请从 FoxReader 设置中复制配对码。' },
        allowedOrigin,
      );
      return;
    }

    if (req.method === 'GET' && pathname === '/api/folders') {
      try {
        const overview = this.deps.getDatabase().getLibraryOverview();
        this.sendJson(
          res,
          200,
          {
            ok: true,
            folders: overview.folders,
            totalCount: overview.totalCount,
            unclassifiedCount: overview.unclassifiedCount,
          },
          allowedOrigin,
        );
      } catch (err) {
        this.sendJson(
          res,
          500,
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          allowedOrigin,
        );
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/import') {
      const meta = parseMetaHeader(req.headers['x-foxreader-meta']);
      const safeFileName = sanitizePdfFileName(meta.fileName);
      const dataDir = this.deps.getDataDir();
      const tempDir = path.join(dataDir, 'pdfs');
      const tempPath = path.join(tempDir, `.connector-tmp-${crypto.randomUUID()}.pdf`);
      const startedAt = Date.now();

      try {
        const { totalBytes, sha256 } = await streamPdfRequestToTempFile(req, tempPath);
        const receiveMs = Date.now() - startedAt;

        const saveStart = Date.now();
        const db = this.deps.getDatabase();
        const result = await db.importPreparedPdfFile({
          tempPath,
          sha256,
          fileSize: totalBytes,
          fileName: safeFileName,
          folderId: meta.folderId ?? null,
          dataDir,
          metadata: {
            title: meta.title,
            authors: meta.authors,
            affiliations: meta.affiliations,
            year: meta.year,
            doi: meta.doi,
            arxivId: meta.arxivId,
            venue: meta.venue,
          },
        });
        const saveMs = Date.now() - saveStart;

        if (result.status === 'error') {
          await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
          this.sendJson(
            res,
            400,
            { ok: false, error: result.error || '导入 PDF 失败。' },
            allowedOrigin,
          );
          return;
        }

        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
        this.deps.onPaperImported?.(result);
        this.sendJson(
          res,
          200,
          {
            ok: true,
            status: result.status,
            repaired: Boolean(result.repaired),
            metrics: {
              bytes: totalBytes,
              receiveMs,
              saveMs,
            },
            paper: result.paper
              ? {
                  id: result.paper.id,
                  title: result.paper.title,
                  folderId: result.paper.folderId,
                }
              : undefined,
          },
          allowedOrigin,
        );
      } catch (err) {
        if (err instanceof InvalidPdfMagicError) {
          this.sendJson(res, 400, { ok: false, error: err.message }, allowedOrigin);
          return;
        }
        if (err instanceof PayloadTooLargeError) {
          this.sendJson(res, 413, { ok: false, error: 'PDF 文件超过 200 MB 限制。' }, allowedOrigin);
          return;
        }
        this.sendJson(
          res,
          500,
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          allowedOrigin,
        );
      } finally {
        await fs.promises.rm(tempPath, { force: true }).catch(() => undefined);
      }
      return;
    }

    this.sendJson(res, 404, { ok: false, error: 'Not found.' }, allowedOrigin);
  }
}
