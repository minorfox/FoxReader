import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  protocol,
  safeStorage,
  shell,
} from 'electron';
import { exportBibtexCollection } from '../shared/bibtex.js';
import { ConnectorHttpServer } from './connectorServer.js';
import { DataDirLock } from './dataLock.js';
import { FoxReaderDatabase } from './database.js';
import { LlmClientManager } from './llmClient.js';
import { buildPaperSystemPrompt, extractThinkBlocks } from './llmCore.js';
import { checkLatestGithubRelease, fetchOpenAlexMetadata, translateSelectionText } from './onlineMetadata.js';
import { extractOpenFilePaths } from './openFileArgs.js';
import { SettingsManager, type SecretCodec } from './settings.js';
import { AppUpdaterManager } from './updater.js';
import {
  extractExecutableFromWindowsCommand,
  normalizeAllowedExternalUrl,
} from '../shared/llmUrl.js';
import { unwrapOuterMarkdownFence } from '../shared/markdownNormalize.js';
import type {
  AppMenuAction,
  CreateAnnotationInput,
  DataDirLockInfo,
  DownloadUpdateInput,
  EnrichPaperOnlineInput,
  LlmChatTurn,
  LlmStreamEvent,
  PaperListQuery,
  SaveLlmProfileInput,
  StartPaperAiStreamInput,
  UpdateAnnotationInput,
  UpdatePaperMetadataInput,
} from '../shared/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'foxpdf',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;
let settingsManager: SettingsManager;
let database: FoxReaderDatabase;
let connectorServer: ConnectorHttpServer | null = null;
const dataDirLock = new DataDirLock();
const appUpdater = new AppUpdaterManager();
const llmClient = new LlmClientManager();
let currentLockWarning: DataDirLockInfo | null = null;

let winElevatedPromise: Promise<boolean> | null = null;
function isWindowsProcessElevated(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (!winElevatedPromise) {
    winElevatedPromise = new Promise((resolve) => {
      execFile('fltmc.exe', [], { windowsHide: true }, (err) => {
        resolve(!err);
      });
    });
  }
  return winElevatedPromise;
}

function runExecFile(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { windowsHide: true }, (err) => {
      if (err) {
        reject(err);
        return;
      }
      resolve();
    });
  });
}

function queryWindowsRegistry(keyPath: string, valueName?: string): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('');
  const args = valueName ? ['query', keyPath, '/v', valueName] : ['query', keyPath, '/ve'];
  return new Promise((resolve) => {
    execFile('reg.exe', args, { windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve('');
        return;
      }
      resolve(stdout);
    });
  });
}

async function resolveWindowsDefaultBrowserExe(): Promise<string | null> {
  const userChoiceOut =
    (await queryWindowsRegistry(
      'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoiceLatest\\ProgId',
      'ProgId',
    )) ||
    (await queryWindowsRegistry(
      'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice',
      'ProgId',
    ));

  const progMatch = /REG_SZ\s+([^\r\n]+)/i.exec(userChoiceOut);
  const progId = progMatch?.[1]?.trim() ?? '';

  let cmdOut = '';
  if (progId) {
    cmdOut =
      (await queryWindowsRegistry(`HKCU\\Software\\Classes\\${progId}\\shell\\open\\command`)) ||
      (await queryWindowsRegistry(`HKCR\\${progId}\\shell\\open\\command`));
  }
  if (!cmdOut) {
    cmdOut = await queryWindowsRegistry('HKCR\\https\\shell\\open\\command');
  }

  const cmdMatch = /REG_(?:EXPAND_)?SZ\s+([^\r\n]+)/i.exec(cmdOut);
  const rawCmd = cmdMatch?.[1]?.trim() ?? '';
  if (!rawCmd) return null;

  const exe = extractExecutableFromWindowsCommand(rawCmd, process.env);
  if (!exe || !fs.existsSync(exe)) return null;

  const baseName = path.basename(exe).toLowerCase();
  if (baseName === 'iexplore.exe' || baseName === 'rundll32.exe' || baseName === 'foxreader.exe') {
    return null;
  }
  return exe;
}

function spawnDetachedGui(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawn(bin, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.once('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}

function tryOpenViaWindowsExplorer(safeUrl: string): Promise<boolean> {
  // Explorer treats unescaped commas as CLI switch delimiters
  const explorerUrl = safeUrl.replace(/,/g, '%2C');
  return new Promise<boolean>((resolve) => {
    execFile('explorer.exe', [explorerUrl], { windowsHide: false }, (err) => {
      // explorer.exe routinely exits with status 1 after delegating to the running desktop shell
      const spawnCode = (err as NodeJS.ErrnoException | null)?.code;
      resolve(typeof spawnCode !== 'string');
    });
  });
}

function openUrlViaWindowsPowerShell(safeUrl: string): Promise<void> {
  const psExe = path.join(
    process.env.SystemRoot || 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );
  const bin = fs.existsSync(psExe) ? psExe : 'powershell.exe';
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:FOX_OPEN_URL",
      ],
      {
        windowsHide: true,
        env: { ...process.env, FOX_OPEN_URL: safeUrl },
      },
      (err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      },
    );
  });
}

async function openUrlOnWindows(safeUrl: string): Promise<void> {
  // PowerShell Start-Process uses .NET UseShellExecute=true without SEE_MASK_FLAG_NO_UI,
  // matching the working Windows Shell handoff even when Chromium/Chrome runs at differing integrity.
  try {
    await openUrlViaWindowsPowerShell(safeUrl);
    return;
  } catch {
    // Fall through to registry-resolved browser & desktop shell fallbacks
  }

  if (await isWindowsProcessElevated()) {
    if (await tryOpenViaWindowsExplorer(safeUrl)) return;
  } else {
    const defaultExe = await resolveWindowsDefaultBrowserExe();
    if (defaultExe) {
      try {
        await spawnDetachedGui(defaultExe, [safeUrl]);
        return;
      } catch {
        // Fall through to standard browser candidates
      }
    }
  }

  const browserCandidates = [
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      'Microsoft\\Edge\\Application\\msedge.exe',
    ),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Mozilla Firefox\\firefox.exe'),
    path.join(
      process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
      'Mozilla Firefox\\firefox.exe',
    ),
  ].filter((p) => Boolean(p) && fs.existsSync(p));

  for (const bin of browserCandidates) {
    try {
      await spawnDetachedGui(bin, [safeUrl]);
      return;
    } catch {
      // Try next browser binary
    }
  }

  if (await tryOpenViaWindowsExplorer(safeUrl)) return;

  try {
    await runExecFile('rundll32.exe', ['url.dll,FileProtocolHandler', safeUrl]);
    return;
  } catch {
    // Final fallback to Electron shell.openExternal
  }

  await shell.openExternal(safeUrl);
}

async function openExternalUrlSafely(rawUrl: string): Promise<void> {
  const safeUrl = normalizeAllowedExternalUrl(rawUrl);

  if (process.platform === 'win32') {
    await openUrlOnWindows(safeUrl);
    return;
  }

  if (process.platform === 'darwin') {
    try {
      await runExecFile('/usr/bin/open', [safeUrl]);
      return;
    } catch {
      await shell.openExternal(safeUrl, { activate: true });
      return;
    }
  }

  try {
    await runExecFile('xdg-open', [safeUrl]);
  } catch {
    await shell.openExternal(safeUrl);
  }
}

function createElectronSecretCodec(): SecretCodec {
  return {
    encrypt: (plain: string) => {
      if (!plain) return '';
      if (safeStorage.isEncryptionAvailable()) {
        return `enc:${safeStorage.encryptString(plain).toString('base64')}`;
      }
      return `plain:${Buffer.from(plain, 'utf-8').toString('base64')}`;
    },
    decrypt: (stored: string) => {
      if (!stored) return '';
      if (stored.startsWith('enc:')) {
        if (!safeStorage.isEncryptionAvailable()) return '';
        return safeStorage.decryptString(Buffer.from(stored.slice('enc:'.length), 'base64'));
      }
      if (stored.startsWith('plain:')) {
        return Buffer.from(stored.slice('plain:'.length), 'base64').toString('utf-8');
      }
      return stored;
    },
  };
}
const pendingOpenFiles: string[] = [];
let rendererReadyForOpenFiles = false;

function queueOrDispatchOpenFiles(filePaths: string[]): void {
  if (filePaths.length === 0) return;

  if (rendererReadyForOpenFiles && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:openFilesRequested', filePaths);
    return;
  }

  for (const fp of filePaths) {
    const key = process.platform === 'win32' ? fp.toLowerCase() : fp;
    const exists = pendingOpenFiles.some(
      (existing) => (process.platform === 'win32' ? existing.toLowerCase() : existing) === key,
    );
    if (!exists) {
      pendingOpenFiles.push(fp);
    }
  }
}

function focusMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) {
      mainWindow.restore();
    }
    mainWindow.show();
    mainWindow.focus();
  } else if (app.isReady() && database) {
    mainWindow = createMainWindow();
  }
}

function getAppIconPath(): string | undefined {
  const candidate = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.resolve(app.getAppPath(), 'build', 'icon.png');
  return fs.existsSync(candidate) ? candidate : undefined;
}

function createMainWindow(): BrowserWindow {
  const preloadPath = path.join(__dirname, '../preload/index.cjs');
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    title: 'FoxReader',
    icon: getAppIconPath(),
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform !== 'darwin') {
    win.removeMenu();
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      if (input.key === 'F11') {
        event.preventDefault();
        win.setFullScreen(!win.isFullScreen());
        return;
      }
      if (input.control && !input.alt && !input.shift && input.key === ',') {
        event.preventDefault();
        sendMenuAction('open-settings');
        return;
      }
      if (input.control && !input.alt && !input.shift && input.key.toLowerCase() === 'o') {
        event.preventDefault();
        sendMenuAction('import-files');
        return;
      }
      if (
        input.key === 'F12' ||
        (input.control && input.shift && !input.alt && input.key.toLowerCase() === 'i')
      ) {
        event.preventDefault();
        win.webContents.toggleDevTools();
        return;
      }
      if (!app.isPackaged && input.control && !input.alt && input.key.toLowerCase() === 'r') {
        event.preventDefault();
        if (input.shift) win.webContents.reloadIgnoringCache();
        else win.webContents.reload();
      }
    });
  }

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
      rendererReadyForOpenFiles = false;
    }
  });

  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      rendererReadyForOpenFiles = false;
    }
  });

  win.on('enter-full-screen', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('app:fullscreenChanged', true);
    }
  });

  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) {
      win.webContents.send('app:fullscreenChanged', false);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void openExternalUrlSafely(url).catch(() => undefined);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL;
    const isAppUrl =
      (Boolean(devServerUrl) && url.startsWith(devServerUrl!)) || url.startsWith('file://');
    if (!isAppUrl) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) {
        void openExternalUrlSafely(url).catch(() => undefined);
      }
    }
  });

  return win;
}

function getPdfjsDistRoot(): string {
  if (app.isPackaged) {
    const fromResources = path.resolve(process.resourcesPath, 'pdfjs-dist');
    if (fs.existsSync(fromResources)) return fromResources;
  }
  const fromApp = path.resolve(app.getAppPath(), 'node_modules', 'pdfjs-dist');
  if (fs.existsSync(fromApp)) return fromApp;
  return path.resolve(__dirname, '../../node_modules/pdfjs-dist');
}

const ALLOWED_PDFJS_BUCKETS = new Set(['cmaps', 'standard_fonts', 'wasm', 'iccs']);
const pdfAssetCache = new Map<string, Uint8Array>();

function getAssetContentType(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.wasm') return 'application/wasm';
  if (ext === '.js' || ext === '.mjs') return 'text/javascript; charset=utf-8';
  return 'application/octet-stream';
}

function parseByteRange(rangeHeader: string, fileSize: number): { start: number; end: number } | 'unsatisfiable' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const [, startStr, endStr] = match;
  if (!startStr && !endStr) return null;

  let start: number;
  let end: number;
  if (!startStr) {
    const suffixLen = Number.parseInt(endStr, 10);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return 'unsatisfiable';
    start = Math.max(0, fileSize - suffixLen);
    end = fileSize - 1;
  } else {
    start = Number.parseInt(startStr, 10);
    end = endStr ? Number.parseInt(endStr, 10) : fileSize - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 'unsatisfiable';
    end = Math.min(end, fileSize - 1);
  }

  if (start < 0 || start >= fileSize || start > end) {
    return 'unsatisfiable';
  }
  return { start, end };
}

const MAX_SYNC_RANGE_BYTES = 4 * 1024 * 1024;

async function readFileSlice(filePath: string, start: number, end: number): Promise<Uint8Array> {
  const length = end - start + 1;
  const buffer = Buffer.allocUnsafe(length);
  const fh = await fs.promises.open(filePath, 'r');
  try {
    let totalRead = 0;
    while (totalRead < length) {
      const { bytesRead } = await fh.read(buffer, totalRead, length - totalRead, start + totalRead);
      if (bytesRead === 0) break;
      totalRead += bytesRead;
    }
    return new Uint8Array(buffer.buffer, buffer.byteOffset, totalRead);
  } finally {
    await fh.close();
  }
}

function createAbortableStreamResponse(
  stream: fs.ReadStream,
  signal: AbortSignal | undefined,
  status: number,
  headers: Record<string, string>,
): Response {
  const onAbort = () => {
    stream.destroy();
  };
  if (signal?.aborted) {
    stream.destroy();
  } else if (signal) {
    signal.addEventListener('abort', onAbort, { once: true });
    stream.once('close', () => signal.removeEventListener('abort', onAbort));
  }
  stream.on('error', () => {
    // Ignore stream errors triggered by request cancellation
  });
  return new Response(
    Readable.toWeb(stream) as unknown as NonNullable<ConstructorParameters<typeof Response>[0]>,
    { status, headers },
  );
}

function registerFoxPdfProtocol(): void {
  protocol.handle('foxpdf', async (request) => {
    try {
      const parsed = new URL(request.url);
      const fileName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));

      if (parsed.hostname === 'paper') {
        if (!/^[a-f0-9]{64}\.pdf$/i.test(fileName)) {
          return new Response('Invalid PDF identifier', { status: 400 });
        }
        const pdfsRoot = path.resolve(settingsManager.getDataDir(), 'pdfs');
        const targetPath = path.resolve(pdfsRoot, fileName);
        if (!targetPath.startsWith(pdfsRoot + path.sep)) {
          return new Response('Forbidden', { status: 403 });
        }
        let stat: fs.Stats;
        try {
          stat = await fs.promises.stat(targetPath);
        } catch {
          return new Response('PDF not found', { status: 404 });
        }
        const fileSize = stat.size;
        if (request.method === 'HEAD') {
          return new Response(null, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Accept-Ranges': 'bytes',
              'Content-Length': String(fileSize),
            },
          });
        }
        if (fileSize === 0) {
          return new Response(new Uint8Array(0), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Accept-Ranges': 'bytes',
              'Content-Length': '0',
            },
          });
        }

        const rangeHeader = request.headers.get('range');
        if (rangeHeader) {
          const byteRange = parseByteRange(rangeHeader, fileSize);
          if (byteRange === 'unsatisfiable') {
            return new Response(null, {
              status: 416,
              headers: { 'Content-Range': `bytes */${fileSize}` },
            });
          }
          if (byteRange) {
            const { start, end } = byteRange;
            const rangeLen = end - start + 1;
            const headers = {
              'Content-Type': 'application/pdf',
              'Accept-Ranges': 'bytes',
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Content-Length': String(rangeLen),
            };
            // Close file handles immediately on chunked PDF.js reads to avoid Windows EBUSY on delete
            if (rangeLen <= MAX_SYNC_RANGE_BYTES) {
              const slice = await readFileSlice(targetPath, start, end);
              return new Response(slice, { status: 206, headers });
            }
            const stream = fs.createReadStream(targetPath, { start, end });
            return createAbortableStreamResponse(stream, request.signal, 206, headers);
          }
        }

        const stream = fs.createReadStream(targetPath);
        return createAbortableStreamResponse(stream, request.signal, 200, {
          'Content-Type': 'application/pdf',
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
        });
      }

      if (parsed.hostname === 'snapshot') {
        if (!/^[a-f0-9-]{36}\.png$/i.test(fileName)) {
          return new Response('Invalid snapshot identifier', { status: 400 });
        }
        const snapshotsRoot = path.resolve(settingsManager.getDataDir(), 'snapshots');
        const targetPath = path.resolve(snapshotsRoot, fileName);
        if (!targetPath.startsWith(snapshotsRoot + path.sep)) {
          return new Response('Forbidden', { status: 403 });
        }
        try {
          const data = await fs.promises.readFile(targetPath);
          return new Response(new Uint8Array(data), {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Cache-Control': 'public, max-age=3600',
            },
          });
        } catch {
          return new Response('Snapshot not found', { status: 404 });
        }
      }

      if (parsed.hostname === 'assets') {
        const segments = fileName.split('/').filter(Boolean);
        if (segments.length !== 2) {
          return new Response('Invalid asset path', { status: 400 });
        }
        const [bucket, assetFile] = segments;
        if (!ALLOWED_PDFJS_BUCKETS.has(bucket) || !/^[a-zA-Z0-9._-]+$/.test(assetFile)) {
          return new Response('Invalid asset path', { status: 400 });
        }
        const cacheKey = `${bucket}/${assetFile}`;
        let bytes = pdfAssetCache.get(cacheKey);
        if (!bytes) {
          const bucketRoot = path.resolve(getPdfjsDistRoot(), bucket);
          const targetPath = path.resolve(bucketRoot, assetFile);
          if (!targetPath.startsWith(bucketRoot + path.sep)) {
            return new Response('Forbidden', { status: 403 });
          }
          if (!fs.existsSync(targetPath)) {
            return new Response('Asset not found', { status: 404 });
          }
          bytes = new Uint8Array(await fs.promises.readFile(targetPath));
          pdfAssetCache.set(cacheKey, bytes);
        }
        return new Response(new Uint8Array(bytes), {
          status: 200,
          headers: {
            'Content-Type': getAssetContentType(assetFile),
            'Cache-Control': 'public, max-age=31536000, immutable',
          },
        });
      }

      return new Response('Forbidden', { status: 403 });
    } catch {
      return new Response('Bad request', { status: 400 });
    }
  });
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:getSettings', () => ({
    ...settingsManager.getSettings(),
    appVersion: app.getVersion(),
    lockWarning: currentLockWarning,
    connector: connectorServer?.getStatus(),
  }));

  ipcMain.handle('app:resetConnectorToken', () => {
    settingsManager.resetConnectorToken();
    return (
      connectorServer?.getStatus() ?? {
        running: false,
        host: '127.0.0.1',
        port: 24861,
        token: settingsManager.getConnectorToken(),
      }
    );
  });

  ipcMain.handle('app:acknowledgeLockWarning', () => {
    dataDirLock.forceAcquire(settingsManager.getDataDir());
    currentLockWarning = null;
  });

  ipcMain.handle('app:quit', () => {
    dataDirLock.release();
    database?.close();
    app.quit();
  });

  ipcMain.handle('app:selectDataDir', async () => {
    const dialogOpts = {
      title: '选择 FoxReader 数据目录',
      defaultPath: settingsManager.getDataDir(),
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const nextDir = result.filePaths[0];
    if (path.resolve(nextDir) === path.resolve(settingsManager.getDataDir())) {
      return {
        ...settingsManager.getSettings(),
        appVersion: app.getVersion(),
        lockWarning: currentLockWarning,
        connector: connectorServer?.getStatus(),
      };
    }
    dataDirLock.release();
    database.close();
    const updated = settingsManager.setDataDir(nextDir);
    currentLockWarning = dataDirLock.acquire(updated.dataDir);
    database = new FoxReaderDatabase(updated.dataDir);
    return {
      ...updated,
      appVersion: app.getVersion(),
      lockWarning: currentLockWarning,
      connector: connectorServer?.getStatus(),
    };
  });

  const ALLOWED_DATA_SUBDIRS = new Set(['pdfs', 'docs', 'snapshots']);
  ipcMain.handle('app:openDataDir', async (_event, subDir?: 'pdfs' | 'docs' | 'snapshots') => {
    const baseDir = settingsManager.getDataDir();
    const target =
      subDir && ALLOWED_DATA_SUBDIRS.has(subDir) ? path.join(baseDir, subDir) : baseDir;
    if (subDir && ALLOWED_DATA_SUBDIRS.has(subDir)) {
      fs.mkdirSync(target, { recursive: true });
    }
    await shell.openPath(target);
  });

  ipcMain.handle('app:isFullscreen', () =>
    Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()),
  );

  ipcMain.handle('app:consumePendingOpenFiles', () => {
    rendererReadyForOpenFiles = true;
    if (pendingOpenFiles.length === 0) {
      return [];
    }
    const batch = [...pendingOpenFiles];
    pendingOpenFiles.length = 0;
    return batch;
  });

  ipcMain.handle('app:toggleFullscreen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('app:checkUpdate', () => checkLatestGithubRelease(app.getVersion()));

  ipcMain.handle('app:downloadUpdate', (_event, input: DownloadUpdateInput) =>
    appUpdater.downloadUpdate(input, (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:updateDownloadState', state);
      }
    }),
  );

  ipcMain.handle('app:cancelUpdateDownload', () => {
    appUpdater.cancelDownload();
  });

  ipcMain.handle('app:applyDownloadedUpdate', (_event, filePath: string) =>
    appUpdater.applyUpdate(filePath, () => {
      dataDirLock.release();
      database?.close();
    }),
  );

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    await openExternalUrlSafely(url);
  });

  ipcMain.handle('library:getOverview', () => database.getLibraryOverview());

  ipcMain.handle('folders:create', (_event, name: string, parentId: string | null) =>
    database.createFolder(name, parentId),
  );

  ipcMain.handle('folders:rename', (_event, id: string, name: string) =>
    database.renameFolder(id, name),
  );

  ipcMain.handle('folders:move', (_event, id: string, parentId: string | null) =>
    database.moveFolder(id, parentId),
  );

  ipcMain.handle('folders:delete', (_event, id: string) => database.deleteFolder(id));

  ipcMain.handle('papers:list', (_event, query: PaperListQuery) => database.listPapers(query));

  ipcMain.handle('papers:importPaths', async (_event, filePaths: string[], folderId: string | null) => {
    const dataDir = settingsManager.getDataDir();
    const results = [];
    for (const filePath of filePaths) {
      results.push(await database.importPdfFile(filePath, folderId, dataDir));
    }
    return results;
  });

  ipcMain.handle('papers:pickAndImport', async (_event, folderId: string | null) => {
    const dialogOpts = {
      title: '导入文档',
      filters: [
        { name: '支持的文档 (PDF / Markdown)', extensions: ['pdf', 'md', 'markdown'] },
        { name: 'PDF 文件', extensions: ['pdf'] },
        { name: 'Markdown 文件', extensions: ['md', 'markdown'] },
      ],
      properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return [];
    }
    const dataDir = settingsManager.getDataDir();
    const items = [];
    for (const filePath of result.filePaths) {
      items.push(await database.importPdfFile(filePath, folderId, dataDir));
    }
    return items;
  });

  ipcMain.handle('papers:readMarkdown', (_event, sha256: string) =>
    database.readMarkdownContent(sha256, settingsManager.getDataDir()),
  );

  ipcMain.handle('papers:checkFileStatus', (_event, paperId: string) =>
    database.checkPaperFileStatus(paperId, settingsManager.getDataDir()),
  );

  ipcMain.handle('papers:relinkFile', async (_event, paperId: string) => {
    const paper = database.getPaperById(paperId);
    if (!paper) {
      return { ok: false, error: '未找到对应的文献记录。' };
    }
    const filters =
      paper.fileType === 'md'
        ? [{ name: 'Markdown 文件', extensions: ['md', 'markdown'] }]
        : [{ name: 'PDF 文件', extensions: ['pdf'] }];
    const dialogOpts = {
      title: '选择原始文档以重新关联',
      filters,
      properties: ['openFile'] as ('openFile')[],
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (result.canceled || result.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    return database.relinkPaperFile(paperId, result.filePaths[0], settingsManager.getDataDir());
  });

  ipcMain.handle('papers:updateMetadata', (_event, paperId: string, input: UpdatePaperMetadataInput) =>
    database.updatePaperMetadata(paperId, input),
  );

  ipcMain.handle('papers:enrichOnline', (_event, input: EnrichPaperOnlineInput) =>
    fetchOpenAlexMetadata(input),
  );

  ipcMain.handle('papers:exportBibtex', async (_event, paperIds: string[], defaultFileName?: string) => {
    const papers = database.getPapersByIds(Array.isArray(paperIds) ? paperIds : []);
    if (papers.length === 0) {
      return { ok: false, error: '没有可导出的论文。' };
    }
    const content = exportBibtexCollection(papers);
    const dialogOpts = {
      title: '导出 BibTeX 引用文件',
      defaultPath: defaultFileName || 'foxreader-references.bib',
      filters: [{ name: 'BibTeX 文件', extensions: ['bib'] }],
    };
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, dialogOpts)
      : await dialog.showSaveDialog(dialogOpts);
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      await fs.promises.writeFile(result.filePath, content, 'utf-8');
      return { ok: true, filePath: result.filePath, count: papers.length };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle('translate:text', (_event, text: string) => translateSelectionText(text));

  ipcMain.handle('papers:moveToFolder', (_event, paperId: string, folderId: string | null) =>
    database.movePaperToFolder(paperId, folderId),
  );

  ipcMain.handle('papers:moveManyToFolder', (_event, paperIds: string[], folderId: string | null) =>
    database.movePapersToFolder(Array.isArray(paperIds) ? paperIds : [], folderId),
  );

  ipcMain.handle(
    'papers:updateProgress',
    (_event, paperId: string, lastPage: number, lastZoom: number, lastScrollRatio?: number) => {
      try {
        database?.updatePaperProgress(paperId, lastPage, lastZoom, lastScrollRatio);
      } catch {
        // Ignore transient write errors during app shutdown
      }
    },
  );

  ipcMain.handle('papers:delete', async (_event, paperId: string) => {
    await database.deletePaper(paperId, settingsManager.getDataDir());
  });

  ipcMain.handle('papers:deleteMany', async (_event, paperIds: string[]) =>
    database.deletePapers(paperIds, settingsManager.getDataDir()),
  );

  ipcMain.handle('annotations:list', (_event, paperId: string) => database.listAnnotations(paperId));

  ipcMain.handle('annotations:create', (_event, input: CreateAnnotationInput) =>
    database.createAnnotation(input, settingsManager.getDataDir()),
  );

  ipcMain.handle('annotations:update', (_event, id: string, input: UpdateAnnotationInput) =>
    database.updateAnnotation(id, input),
  );

  ipcMain.handle('annotations:delete', (_event, id: string) =>
    database.deleteAnnotation(id, settingsManager.getDataDir()),
  );

  ipcMain.handle('tags:setPaperTags', (_event, paperId: string, tagNames: string[]) =>
    database.setPaperTags(paperId, tagNames),
  );

  ipcMain.handle('tags:delete', (_event, tagId: string) => database.deleteTag(tagId));

  ipcMain.handle('notes:get', (_event, paperId: string) => database.getPaperNote(paperId));

  ipcMain.handle('notes:save', (_event, paperId: string, contentMd: string) =>
    database.savePaperNote(paperId, contentMd),
  );

  ipcMain.handle('llm:saveProfile', (_event, input: SaveLlmProfileInput) =>
    settingsManager.saveLlmProfile(input),
  );

  ipcMain.handle('llm:deleteProfile', (_event, profileId: string) =>
    settingsManager.deleteLlmProfile(profileId),
  );

  ipcMain.handle('llm:setActiveProfile', (_event, profileId: string) =>
    settingsManager.setActiveLlmProfile(profileId),
  );

  ipcMain.handle(
    'llm:testProfile',
    (_event, input: { profileId?: string; baseUrl: string; model: string; apiKey?: string }) => {
      let resolvedKey = (input.apiKey ?? '').trim();
      if (!resolvedKey && input.profileId) {
        resolvedKey = settingsManager.getResolvedLlmCredentials(input.profileId)?.apiKey ?? '';
      }
      return llmClient.testProfile({
        baseUrl: input.baseUrl,
        apiKey: resolvedKey,
        model: input.model,
      });
    },
  );

  ipcMain.handle(
    'llm:fetchModels',
    (_event, input: { profileId?: string; baseUrl: string; apiKey?: string }) => {
      let resolvedKey = (input.apiKey ?? '').trim();
      if (!resolvedKey && input.profileId) {
        resolvedKey = settingsManager.getResolvedLlmCredentials(input.profileId)?.apiKey ?? '';
      }
      return llmClient.fetchModels({
        baseUrl: input.baseUrl,
        apiKey: resolvedKey,
      });
    },
  );

  ipcMain.handle('ai:listMessages', (_event, paperId: string) =>
    database.listPaperAiMessages(paperId),
  );

  ipcMain.handle('ai:deleteMessage', (_event, messageId: string) => {
    database.deletePaperAiMessage(messageId);
  });

  ipcMain.handle('ai:clearMessages', (_event, paperId: string) => {
    database.clearPaperAiMessages(paperId);
  });

  ipcMain.handle('ai:cancelStream', (_event, requestId: string) => {
    llmClient.cancelStream(requestId);
  });

  ipcMain.handle('ai:startStream', async (_event, input: StartPaperAiStreamInput) => {
    const creds = settingsManager.getResolvedLlmCredentials(input.profileId);
    if (!creds) {
      return { ok: false, error: '请先在「设置 → AI 大模型 API 源配置」中添加并启用一个模型。' };
    }

    const paper = database.getPaperById(input.paperId);
    if (!paper) {
      return { ok: false, error: '未找到对应的论文记录。' };
    }

    const userPrompt = input.userPrompt.trim();
    if (!userPrompt) {
      return { ok: false, error: '分析提问内容不能为空。' };
    }

    const emitStream = (payload: LlmStreamEvent) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:llmStreamEvent', payload);
      }
    };

    const userMessage = database.appendPaperAiMessage({
      paperId: paper.id,
      role: 'user',
      contentMd: userPrompt,
      promptPreset: input.promptPreset ?? '',
    });

    const isPdf = paper.fileType === 'pdf';
    const recentHistory = (input.history ?? []).slice(-10).map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));

    const messages: LlmChatTurn[] = [
      {
        role: 'system',
        content: `${buildPaperSystemPrompt(isPdf)}\n\n=== 当前论文原文与元数据 ===\n${input.paperContext}`,
      },
      ...recentHistory,
      { role: 'user', content: userPrompt },
    ];

    void (async () => {
      let accContent = '';
      let accReasoning = '';
      let pendingContent = '';
      let pendingReasoning = '';
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushDeltas = () => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (!pendingContent && !pendingReasoning) return;
        emitStream({
          requestId: input.requestId,
          paperId: paper.id,
          type: 'delta',
          ...(pendingContent ? { contentDelta: pendingContent } : {}),
          ...(pendingReasoning ? { reasoningDelta: pendingReasoning } : {}),
        });
        pendingContent = '';
        pendingReasoning = '';
      };

      try {
        const res = await llmClient.runStream({
          requestId: input.requestId,
          baseUrl: creds.profile.baseUrl,
          apiKey: creds.apiKey,
          model: creds.profile.model,
          temperature: creds.profile.temperature,
          messages,
          onDelta: ({ contentDelta, reasoningDelta }) => {
            if (contentDelta) {
              accContent += contentDelta;
              pendingContent += contentDelta;
            }
            if (reasoningDelta) {
              accReasoning += reasoningDelta;
              pendingReasoning += reasoningDelta;
            }
            if (!flushTimer) {
              flushTimer = setTimeout(flushDeltas, 40);
            }
          },
        });

        flushDeltas();

        if (res.aborted) {
          const parsed = extractThinkBlocks(accContent, accReasoning);
          const cleanedAborted = unwrapOuterMarkdownFence(parsed.contentMd).trim();
          const hasAnyContent = cleanedAborted.length > 0 || parsed.reasoningMd.length > 0;
          const assistantMessage = hasAnyContent
            ? database.appendPaperAiMessage({
                paperId: paper.id,
                role: 'assistant',
                contentMd: cleanedAborted
                  ? `${cleanedAborted}\n\n*[已手动停止生成]*`
                  : '*[已手动停止生成]*',
                reasoningMd: parsed.reasoningMd,
                modelLabel: `${creds.profile.name} · ${creds.profile.model}`,
                promptPreset: input.promptPreset ?? '',
              })
            : undefined;
          emitStream({
            requestId: input.requestId,
            paperId: paper.id,
            type: 'aborted',
            userMessage,
            ...(assistantMessage ? { assistantMessage } : {}),
          });
          return;
        }

        const parsed = extractThinkBlocks(res.content || accContent, res.reasoning || accReasoning);
        const unwrappedContent = unwrapOuterMarkdownFence(parsed.contentMd).trim();
        const finalContent = unwrappedContent || '*(模型未返回有效文本内容)*';
        const assistantMessage = database.appendPaperAiMessage({
          paperId: paper.id,
          role: 'assistant',
          contentMd: finalContent,
          reasoningMd: parsed.reasoningMd,
          modelLabel: `${creds.profile.name} · ${res.model || creds.profile.model}`,
          promptPreset: input.promptPreset ?? '',
        });
        emitStream({
          requestId: input.requestId,
          paperId: paper.id,
          type: 'done',
          userMessage,
          assistantMessage,
        });
      } catch (err) {
        flushDeltas();
        const message = err instanceof Error ? err.message : String(err);
        emitStream({
          requestId: input.requestId,
          paperId: paper.id,
          type: 'error',
          error: message,
          userMessage,
        });
      }
    })();

    return { ok: true };
  });
}

function sendMenuAction(action: AppMenuAction): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once('did-finish-load', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('app:menuAction', action);
      }
    });
    return;
  }
  mainWindow.webContents.send('app:menuAction', action);
}

function setupApplicationMenu(): void {
  if (process.platform !== 'darwin') {
    // Keep Windows/Linux windows clean without a top menu bar and prevent Alt+drag focus hijack
    Menu.setApplicationMenu(null);
    return;
  }

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: 'about', label: '关于 FoxReader' },
        { type: 'separator' },
        {
          label: '应用设置...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-settings'),
        },
        { type: 'separator' },
        { role: 'services', label: '服务' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏 FoxReader' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { role: 'quit', label: '退出 FoxReader' },
      ],
    },
    {
      label: '文件',
      submenu: [
        {
          label: '导入 PDF / Markdown...',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuAction('import-files'),
        },
        { type: 'separator' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'forceReload', label: '强制重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '重置缩放' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '切换全屏' },
      ],
    },
    {
      label: '设置',
      submenu: [
        {
          label: '应用设置...',
          accelerator: 'CmdOrCtrl+,',
          click: () => sendMenuAction('open-settings'),
        },
        { type: 'separator' },
        {
          label: '切换数据目录...',
          click: () => sendMenuAction('select-data-dir'),
        },
        {
          label: '打开数据目录',
          click: () => {
            void shell.openPath(settingsManager.getDataDir());
          },
        },
        {
          label: '打开 pdfs 目录',
          click: () => {
            const pdfsDir = path.join(settingsManager.getDataDir(), 'pdfs');
            fs.mkdirSync(pdfsDir, { recursive: true });
            void shell.openPath(pdfsDir);
          },
        },
        { type: 'separator' },
        {
          label: '检查更新...',
          click: () => sendMenuAction('check-updates'),
        },
        { type: 'separator' },
        {
          label: 'GitHub 仓库',
          click: () => {
            void openExternalUrlSafely('https://github.com/minorfox/FoxReader').catch(() => undefined);
          },
        },
        {
          label: '关于 FoxReader',
          click: () => {
            const opts = {
              type: 'info' as const,
              title: '关于 FoxReader',
              message: `FoxReader v${app.getVersion()}`,
              detail:
                '纯本地离线科研论文管理与阅读批注工具\n作者：minorfox (lihuang@swufe.edu.cn)\nhttps://github.com/minorfox/FoxReader',
            };
            if (mainWindow && !mainWindow.isDestroyed()) {
              void dialog.showMessageBox(mainWindow, opts);
            } else {
              void dialog.showMessageBox(opts);
            }
          },
        },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// macOS Finder double-click / "Open With" handler (can fire before app.whenReady)
app.on('open-file', (event, filePath) => {
  event.preventDefault();
  const matched = extractOpenFilePaths([process.execPath, filePath], {
    isPackaged: true,
    workingDirectory: process.cwd(),
  });
  if (matched.length > 0) {
    queueOrDispatchOpenFiles(matched);
    if (app.isReady()) {
      focusMainWindow();
    }
  }
});

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine, workingDirectory) => {
    const matched = extractOpenFilePaths(commandLine, {
      isPackaged: app.isPackaged,
      workingDirectory,
    });
    if (matched.length > 0) {
      queueOrDispatchOpenFiles(matched);
    }
    focusMainWindow();
  });

  app.whenReady().then(() => {
    const initialOpenFiles = extractOpenFilePaths(process.argv, {
      isPackaged: app.isPackaged,
      workingDirectory: process.cwd(),
    });
    if (initialOpenFiles.length > 0) {
      queueOrDispatchOpenFiles(initialOpenFiles);
    }

    try {
      settingsManager = new SettingsManager(app.getPath('userData'), createElectronSecretCodec());
      const dataDir = settingsManager.getDataDir();
      currentLockWarning = dataDirLock.acquire(dataDir);
      database = new FoxReaderDatabase(dataDir);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox(
        'FoxReader 启动失败',
        `无法初始化本地数据库（如数据目录位于 OneDrive / iCloud 中，请等待网盘同步完成后重试）：\n\n${detail}`,
      );
      dataDirLock.release();
      app.quit();
      return;
    }

    registerFoxPdfProtocol();
    registerIpcHandlers();
    setupApplicationMenu();
    mainWindow = createMainWindow();

    connectorServer = new ConnectorHttpServer({
      getAppVersion: () => app.getVersion(),
      getDataDir: () => settingsManager.getDataDir(),
      getToken: () => settingsManager.getConnectorToken(),
      getDatabase: () => database,
      onPaperImported: (result) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('app:externalPaperImported', result);
        }
      },
    });
    void connectorServer.start();

    const launchedAfterUpdate = process.argv.includes('--updated');
    setTimeout(() => {
      void appUpdater.cleanupStaleUpdateFiles(launchedAfterUpdate);
    }, 4000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        mainWindow = createMainWindow();
      } else if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        mainWindow.show();
        mainWindow.focus();
      }
    });
  });
}

app.on('will-quit', () => {
  llmClient.cancelAllStreams();
  void connectorServer?.stop();
  dataDirLock.release();
  database?.close();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
