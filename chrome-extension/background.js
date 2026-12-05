const DEFAULT_PORT = 24861;
const CONTEXT_MENU_ID = 'foxreader-import-pdf';
const MAX_PDF_BYTES = 200 * 1024 * 1024;
const FETCH_STALL_TIMEOUT_MS = 30_000;
const FETCH_TOTAL_TIMEOUT_MS = 120_000;
const KEEPALIVE_INTERVAL_MS = 18_000;
const MAX_RECENT_JOBS = 6;

const activeJobs = new Map();
let recentJobs = [];
let keepaliveTimer = null;
let badgeClearTimer = null;
let jobsLoadedPromise = null;

async function getConfig() {
  const stored = await chrome.storage.local.get(['port', 'token', 'lastFolderId']);
  return {
    port: Number.isInteger(stored.port) && stored.port > 0 ? stored.port : DEFAULT_PORT,
    token: typeof stored.token === 'string' ? stored.token.trim() : '',
    lastFolderId: typeof stored.lastFolderId === 'string' ? stored.lastFolderId : '',
  };
}

function getBaseUrl(port) {
  return `http://127.0.0.1:${port}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function encodeMetaHeader(meta) {
  const json = JSON.stringify(meta);
  const bytes = new TextEncoder().encode(json);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function hasPdfMagicHeader(bytesLike) {
  const bytes =
    bytesLike instanceof Uint8Array
      ? bytesLike.subarray(0, Math.min(bytesLike.byteLength, 1024))
      : new Uint8Array(bytesLike, 0, Math.min(bytesLike.byteLength, 1024));
  const sig = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
  for (let i = 0; i <= bytes.length - sig.length; i += 1) {
    let matched = true;
    for (let j = 0; j < sig.length; j += 1) {
      if (bytes[i + j] !== sig[j]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function isDefinitelyNonPdfContentType(contentType) {
  const ct = (contentType || '').toLowerCase();
  return (
    ct.includes('text/html') ||
    ct.includes('application/xhtml') ||
    ct.includes('application/json') ||
    ct.includes('text/plain') ||
    ct.includes('text/xml')
  );
}

function detectFromUrl(rawUrl, tabTitle = '') {
  if (!rawUrl || (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://'))) {
    return null;
  }
  let pdfUrl = '';
  let arxivId = '';
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (/\.pdf(?:[?#].*)?$/i.test(rawUrl) || /\/pdf(?:\/|$)/i.test(parsed.pathname)) {
      pdfUrl = rawUrl;
    }
    if (host === 'arxiv.org' || host.endsWith('.arxiv.org')) {
      const m = /^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/.exec(parsed.pathname);
      if (m) {
        arxivId = m[1];
        pdfUrl = `https://arxiv.org/pdf/${m[1]}.pdf`;
      }
    } else if (!pdfUrl && host === 'openreview.net' && parsed.pathname === '/forum') {
      const forumId = parsed.searchParams.get('id');
      if (forumId) pdfUrl = `https://openreview.net/pdf?id=${encodeURIComponent(forumId)}`;
    } else if (!pdfUrl && host === 'aclanthology.org') {
      const aclMatch = /^\/([A-Za-z0-9.-]+?)\/?$/.exec(parsed.pathname);
      if (aclMatch && !aclMatch[1].endsWith('.pdf')) {
        pdfUrl = `https://aclanthology.org/${aclMatch[1]}.pdf`;
      }
    } else if (!pdfUrl && host === 'huggingface.co') {
      const hfMatch = /^\/papers\/([0-9]+\.[0-9]+(?:v\d+)?)\/?$/.exec(parsed.pathname);
      if (hfMatch) {
        arxivId = hfMatch[1];
        pdfUrl = `https://arxiv.org/pdf/${hfMatch[1]}.pdf`;
      }
    }
  } catch {
    return null;
  }

  let fileName = 'paper.pdf';
  if (pdfUrl) {
    try {
      const u = new URL(pdfUrl);
      const lastSeg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
      if (lastSeg) {
        fileName = /\.pdf$/i.test(lastSeg) ? lastSeg : `${lastSeg}.pdf`;
      }
    } catch {
      // Ignore
    }
  }

  const cleanTitle = (tabTitle || '')
    .replace(/\.pdf$/i, '')
    .replace(/\s*[-|]\s*(arXiv|OpenReview|ACL Anthology).*$/i, '')
    .trim();

  return {
    pdfUrl,
    title: cleanTitle,
    authors: '',
    year: null,
    doi: '',
    arxivId,
    venue: '',
    sourceUrl: rawUrl,
    fileName,
  };
}

function ensureSessionJobsLoaded() {
  if (jobsLoadedPromise) return jobsLoadedPromise;
  jobsLoadedPromise = (async () => {
    try {
      if (chrome.storage?.session) {
        const stored = await chrome.storage.session.get(['recentJobs']);
        if (Array.isArray(stored.recentJobs)) {
          recentJobs = stored.recentJobs.slice(0, MAX_RECENT_JOBS);
        }
      }
    } catch {
      // Ignore session storage errors
    }
  })();
  return jobsLoadedPromise;
}

function getJobsSnapshot() {
  return {
    active: Array.from(activeJobs.values()),
    recent: recentJobs.slice(0, MAX_RECENT_JOBS),
  };
}

function persistAndBroadcastJobs() {
  const snapshot = getJobsSnapshot();
  if (chrome.storage?.session) {
    void chrome.storage.session.set({ recentJobs: snapshot.recent }).catch(() => undefined);
  }
  chrome.runtime.sendMessage({ type: 'JOBS_UPDATED', ...snapshot }, () => {
    // Expected when popup is closed
    void chrome.runtime.lastError;
  });
}

function syncKeepalive() {
  if (activeJobs.size > 0) {
    if (!keepaliveTimer) {
      keepaliveTimer = setInterval(() => {
        if (activeJobs.size === 0) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = null;
          return;
        }
        // Lightweight MV3 API call resets Chrome's 30s Service Worker idle timer while downloads run
        chrome.runtime.getPlatformInfo(() => {
          void chrome.runtime.lastError;
        });
      }, KEEPALIVE_INTERVAL_MS);
    }
  } else if (keepaliveTimer) {
    clearInterval(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function setToolbarBadge(text, bgColor) {
  if (!chrome.action) return;
  void chrome.action.setBadgeText({ text }).catch(() => undefined);
  if (bgColor) {
    void chrome.action.setBadgeBackgroundColor({ color: bgColor }).catch(() => undefined);
  }
  if (chrome.action.setBadgeTextColor) {
    void chrome.action.setBadgeTextColor({ color: '#ffffff' }).catch(() => undefined);
  }
}

function updateBadgeForState(finalOutcome = null) {
  if (badgeClearTimer) {
    clearTimeout(badgeClearTimer);
    badgeClearTimer = null;
  }
  if (activeJobs.size > 0) {
    setToolbarBadge(String(activeJobs.size), '#7c3aed');
    return;
  }
  if (finalOutcome === 'ok') {
    setToolbarBadge('✓', '#059669');
    badgeClearTimer = setTimeout(() => {
      badgeClearTimer = null;
      if (activeJobs.size === 0) setToolbarBadge('', null);
    }, 4500);
    return;
  }
  if (finalOutcome === 'error') {
    setToolbarBadge('!', '#dc2626');
    badgeClearTimer = setTimeout(() => {
      badgeClearTimer = null;
      if (activeJobs.size === 0) setToolbarBadge('', null);
    }, 6500);
    return;
  }
  setToolbarBadge('', null);
}

function notifyUser(message) {
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'FoxReader Connector',
      message,
    });
  } catch {
    // Ignore notification errors
  }
}

async function pingFoxReader() {
  const cfg = await getConfig();
  try {
    const res = await fetch(`${getBaseUrl(cfg.port)}/api/ping`, { method: 'GET' });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, ...data, hasToken: Boolean(cfg.token) };
  } catch {
    return {
      ok: false,
      error: `无法连接到 FoxReader (127.0.0.1:${cfg.port})，请先启动 FoxReader 桌面端。`,
    };
  }
}

async function listFolders() {
  const cfg = await getConfig();
  if (!cfg.token) {
    return { ok: false, authError: true, error: '尚未填写配对码' };
  }
  try {
    const res = await fetch(`${getBaseUrl(cfg.port)}/api/folders`, {
      method: 'GET',
      headers: { 'X-FoxReader-Token': cfg.token },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      return { ok: false, authError: true, error: data.error || '配对码无效' };
    }
    if (!res.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return data;
  } catch {
    return {
      ok: false,
      error: `无法连接到 FoxReader (127.0.0.1:${cfg.port})，请确认软件已打开。`,
    };
  }
}

async function readResponsePdfStream(res, onProgress, abortController) {
  const contentType = res.headers.get('content-type') || '';
  if (isDefinitelyNonPdfContentType(contentType)) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }

  const rawLength = Number.parseInt(res.headers.get('content-length') || '', 10);
  const expectedTotal =
    Number.isFinite(rawLength) && rawLength > 0 && rawLength <= MAX_PDF_BYTES ? rawLength : 0;

  if (!res.body || typeof res.body.getReader !== 'function') {
    const candidate = await res.arrayBuffer();
    if (!hasPdfMagicHeader(candidate)) return null;
    onProgress?.(candidate.byteLength, candidate.byteLength);
    return candidate;
  }

  const reader = res.body.getReader();
  let prealloc = expectedTotal > 0 ? new Uint8Array(expectedTotal) : null;
  const chunks = [];
  let received = 0;
  let headChecked = false;
  let headBuf = new Uint8Array(0);
  let lastProgressAt = 0;
  let stallTimer = null;

  const resetStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      abortController.abort(new Error('下载超时（30 秒内无数据返回），请检查网络或代理节点。'));
    }, FETCH_STALL_TIMEOUT_MS);
  };

  resetStallTimer();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      resetStallTimer();

      if (!value || value.byteLength === 0) continue;

      if (received + value.byteLength > MAX_PDF_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('PDF 文件超过 200 MB 上限。');
      }

      if (!headChecked) {
        const merged = new Uint8Array(Math.min(1024, headBuf.byteLength + value.byteLength));
        merged.set(headBuf, 0);
        const take = Math.min(value.byteLength, 1024 - headBuf.byteLength);
        merged.set(value.subarray(0, take), headBuf.byteLength);
        headBuf = merged;

        if (hasPdfMagicHeader(headBuf)) {
          headChecked = true;
        } else if (headBuf.byteLength >= 1024) {
          await reader.cancel().catch(() => undefined);
          return null;
        }
      }

      if (prealloc) {
        if (received + value.byteLength <= prealloc.byteLength) {
          prealloc.set(value, received);
        } else {
          // Server lied about Content-Length; switch to dynamic chunk list
          chunks.push(prealloc.subarray(0, received), value);
          prealloc = null;
        }
      } else {
        chunks.push(value);
      }
      received += value.byteLength;

      const now = Date.now();
      if (now - lastProgressAt >= 180) {
        lastProgressAt = now;
        onProgress?.(received, expectedTotal);
      }
    }
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
  }

  if (received === 0 || (!headChecked && !hasPdfMagicHeader(headBuf))) {
    return null;
  }

  onProgress?.(received, expectedTotal || received);

  if (prealloc) {
    return received === prealloc.byteLength
      ? prealloc.buffer
      : prealloc.slice(0, received).buffer;
  }

  const out = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out.buffer;
}

async function fetchPdfInPage(tabId, pdfUrl) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (targetUrl) => {
      const cacheMode = targetUrl === window.location.href ? 'force-cache' : 'default';
      const res = await fetch(targetUrl, { credentials: 'include', cache: cacheMode });
      if (!res.ok) {
        return { ok: false, status: res.status };
      }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml') || ct.includes('application/json')) {
        return { ok: false, status: res.status };
      }
      const blob = await res.blob();
      if (blob.size === 0 || blob.size > 200 * 1024 * 1024) {
        return { ok: false, status: res.status };
      }
      // Native C++ FileReader base64 encoding (avoids slow JS loops on multi-MB PDFs)
      const dataUrl = await new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
        fr.onerror = () => reject(new Error('FileReader failed'));
        fr.readAsDataURL(blob);
      });
      return { ok: Boolean(dataUrl), dataUrl };
    },
    args: [pdfUrl],
  });

  const payload = results?.[0]?.result;
  if (!payload?.ok || !payload.dataUrl) {
    return null;
  }
  // Native C++ data-URL decoding (avoids slow JS atob + charCodeAt loops)
  const decodedRes = await fetch(payload.dataUrl);
  return decodedRes.arrayBuffer();
}

async function fetchPdfBytes(pdfUrl, tabId, tabUrl, onProgress) {
  let buffer = null;
  let lastStatus = 0;
  let abortReason = null;

  const controller = new AbortController();
  const totalTimer = setTimeout(() => {
    controller.abort(new Error('PDF 下载总耗时超过 2 分钟，已自动中止。'));
  }, FETCH_TOTAL_TIMEOUT_MS);

  try {
    const res = await fetch(pdfUrl, {
      credentials: 'include',
      signal: controller.signal,
    });
    lastStatus = res.status;
    if (res.ok) {
      buffer = await readResponsePdfStream(res, onProgress, controller);
    } else {
      await res.body?.cancel().catch(() => undefined);
    }
  } catch (err) {
    if (controller.signal.aborted) {
      abortReason =
        controller.signal.reason instanceof Error
          ? controller.signal.reason.message
          : 'PDF 下载超时，请检查网络连接。';
    }
  } finally {
    clearTimeout(totalTimer);
  }

  if (!buffer && !abortReason && tabId && tabUrl) {
    try {
      const pdfOrigin = new URL(pdfUrl).origin;
      const tabOrigin = new URL(tabUrl).origin;
      if (pdfOrigin === tabOrigin) {
        const candidate = await fetchPdfInPage(tabId, pdfUrl);
        if (candidate && hasPdfMagicHeader(candidate)) {
          buffer = candidate;
          onProgress?.(candidate.byteLength, candidate.byteLength);
        }
      }
    } catch {
      // Ignore in-page fallback failure
    }
  }

  if (!buffer) {
    if (abortReason) {
      throw new Error(abortReason);
    }
    if (lastStatus === 401 || lastStatus === 403) {
      throw new Error(`目标站点拒绝访问 (HTTP ${lastStatus})，请先在当前标签页完成登录或直接打开 PDF 页面再试。`);
    }
    throw new Error('未能获取到有效的 PDF 内容（可能被登录页、验证页或反爬拦截）。');
  }

  return buffer;
}

async function importPdfToFoxReader(payload, callbacks = {}) {
  const cfg = await getConfig();
  if (!cfg.token) {
    return { ok: false, authError: true, error: '请先在插件中填入 FoxReader 配对码。' };
  }

  const pdfUrl = (payload.pdfUrl || '').trim();
  if (!pdfUrl || (!pdfUrl.startsWith('http://') && !pdfUrl.startsWith('https://'))) {
    return { ok: false, error: '未识别到有效的 PDF 下载地址（仅支持 http/https 链接）。' };
  }

  const fetchStartedAt = Date.now();
  const pdfBuffer = await fetchPdfBytes(pdfUrl, payload.tabId, payload.tabUrl, callbacks.onDownloadProgress);
  const fetchMs = Date.now() - fetchStartedAt;

  callbacks.onStageChange?.('uploading', {
    bytes: pdfBuffer.byteLength,
    fetchMs,
  });

  const meta = {
    fileName: payload.fileName || 'paper.pdf',
    folderId: payload.folderId || null,
    title: payload.title || undefined,
    authors: payload.authors || undefined,
    year: typeof payload.year === 'number' ? payload.year : undefined,
    doi: payload.doi || undefined,
    arxivId: payload.arxivId || undefined,
    venue: payload.venue || undefined,
    sourceUrl: payload.sourceUrl || pdfUrl,
  };

  const uploadStartedAt = Date.now();
  let res;
  try {
    res = await fetch(`${getBaseUrl(cfg.port)}/api/import`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/pdf',
        'X-FoxReader-Token': cfg.token,
        'X-FoxReader-Meta': encodeMetaHeader(meta),
      },
      body: pdfBuffer,
    });
  } catch {
    return {
      ok: false,
      error: `无法连接到 FoxReader (127.0.0.1:${cfg.port})，请确认软件处于运行状态。`,
    };
  }
  const uploadTotalMs = Date.now() - uploadStartedAt;

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return { ok: false, authError: true, error: data.error || '配对码无效，请重新从 FoxReader 设置中复制。' };
  }
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `导入失败 (HTTP ${res.status})` };
  }

  return {
    ...data,
    timing: {
      bytes: pdfBuffer.byteLength,
      fetchMs,
      uploadTotalMs,
      serverReceiveMs: data.metrics?.receiveMs ?? null,
      serverSaveMs: data.metrics?.saveMs ?? null,
    },
  };
}

async function runImportJob(job, payload) {
  try {
    const result = await importPdfToFoxReader(payload, {
      onDownloadProgress: (downloadedBytes, totalBytes) => {
        job.stage = 'downloading';
        job.downloadedBytes = downloadedBytes;
        job.totalBytes = totalBytes;
        const speedBytesPerSec =
          downloadedBytes > 0 ? downloadedBytes / Math.max(0.2, (Date.now() - job.startedAt) / 1000) : 0;
        const progressLabel =
          totalBytes > 0
            ? `${formatBytes(downloadedBytes)} / ${formatBytes(totalBytes)}`
            : formatBytes(downloadedBytes);
        const speedLabel = speedBytesPerSec > 0 ? ` · ${formatBytes(speedBytesPerSec)}/s` : '';
        job.statusText = `正在下载 PDF（${progressLabel}${speedLabel}）`;
        persistAndBroadcastJobs();
      },
      onStageChange: (stage, info) => {
        job.stage = stage;
        if (info?.bytes) job.bytes = info.bytes;
        if (typeof info?.fetchMs === 'number') job.fetchMs = info.fetchMs;
        job.statusText = `正在写入 FoxReader（${formatBytes(job.bytes)}）...`;
        persistAndBroadcastJobs();
      },
    });

    job.finishedAt = Date.now();
    if (result.ok) {
      const t = result.timing || {};
      job.bytes = t.bytes || job.bytes;
      job.fetchMs = t.fetchMs ?? job.fetchMs;
      job.saveMs = t.uploadTotalMs ?? 0;
      job.paperTitle = result.paper?.title || job.title || job.fileName;
      job.stage = result.status === 'duplicate' ? 'duplicate' : 'done';
      const timingSummary = `${formatBytes(job.bytes)} · 下载 ${formatDuration(job.fetchMs)} / 入库 ${formatDuration(job.saveMs)}`;
      job.statusText =
        result.status === 'duplicate'
          ? `库中已存在（已去重 · ${timingSummary}）`
          : `已导入（${timingSummary}）`;
      activeJobs.delete(job.id);
      recentJobs = [job, ...recentJobs.filter((j) => j.id !== job.id)].slice(0, MAX_RECENT_JOBS);
      syncKeepalive();
      updateBadgeForState('ok');
      persistAndBroadcastJobs();
      notifyUser(`${job.statusText}：${job.paperTitle}`);
    } else {
      job.stage = 'error';
      job.authError = Boolean(result.authError);
      job.error = result.error || '导入失败';
      job.statusText = job.error;
      activeJobs.delete(job.id);
      recentJobs = [job, ...recentJobs.filter((j) => j.id !== job.id)].slice(0, MAX_RECENT_JOBS);
      syncKeepalive();
      updateBadgeForState('error');
      persistAndBroadcastJobs();
      notifyUser(`导入失败：${job.error}`);
    }
  } catch (err) {
    job.finishedAt = Date.now();
    job.stage = 'error';
    job.error = err instanceof Error ? err.message : String(err);
    job.statusText = job.error;
    activeJobs.delete(job.id);
    recentJobs = [job, ...recentJobs.filter((j) => j.id !== job.id)].slice(0, MAX_RECENT_JOBS);
    syncKeepalive();
    updateBadgeForState('error');
    persistAndBroadcastJobs();
    notifyUser(`导入失败：${job.error}`);
  }
}

async function enqueueImportJob(payload) {
  await ensureSessionJobsLoaded();
  const cfg = await getConfig();
  if (!cfg.token) {
    return { ok: false, authError: true, error: '请先在插件中填入 FoxReader 配对码。' };
  }

  const pdfUrl = (payload.pdfUrl || '').trim();
  if (!pdfUrl || (!pdfUrl.startsWith('http://') && !pdfUrl.startsWith('https://'))) {
    return { ok: false, error: '未识别到有效的 PDF 下载地址（仅支持 http/https 链接）。' };
  }

  for (const existing of activeJobs.values()) {
    if (existing.pdfUrl === pdfUrl) {
      return { ok: true, alreadyRunning: true, job: existing, ...getJobsSnapshot() };
    }
  }

  const job = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: (payload.title || payload.fileName || 'paper.pdf').trim(),
    fileName: payload.fileName || 'paper.pdf',
    pdfUrl,
    folderId: payload.folderId || null,
    stage: 'downloading',
    downloadedBytes: 0,
    totalBytes: 0,
    bytes: 0,
    fetchMs: 0,
    saveMs: 0,
    statusText: '正在连接并下载 PDF...',
    error: '',
    startedAt: Date.now(),
    finishedAt: null,
  };

  activeJobs.set(job.id, job);
  syncKeepalive();
  updateBadgeForState();
  persistAndBroadcastJobs();

  // Decoupled background execution: survives popup close
  void runImportJob(job, { ...payload, pdfUrl });

  return { ok: true, job, ...getJobsSnapshot() };
}

async function detectActiveTabInfo(tab) {
  if (!tab || !tab.id || !tab.url) {
    return null;
  }

  const fallback = detectFromUrl(tab.url, tab.title || '');
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['pageExtractor.js'],
    });
    const res = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => globalThis.foxReaderExtractPageInfo?.() ?? null,
    });
    const extracted = res?.[0]?.result;
    if (extracted && (extracted.pdfUrl || extracted.title)) {
      return {
        ...extracted,
        pdfUrl: extracted.pdfUrl || fallback?.pdfUrl || '',
        arxivId: extracted.arxivId || fallback?.arxivId || '',
        tabId: tab.id,
        tabUrl: tab.url,
      };
    }
  } catch {
    // Chrome blocks scripting on built-in PDF viewer & chrome:// pages; use URL fallback
  }

  return fallback ? { ...fallback, tabId: tab.id, tabUrl: tab.url } : null;
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: '导入 PDF 到 FoxReader',
      contexts: ['page', 'link'],
    });
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  const cfg = await getConfig();

  let payload = null;
  if (info.linkUrl) {
    payload = detectFromUrl(info.linkUrl, tab?.title || '') || {
      pdfUrl: info.linkUrl,
      title: '',
      fileName: 'paper.pdf',
      sourceUrl: info.pageUrl || info.linkUrl,
    };
    payload.tabId = tab?.id;
    payload.tabUrl = tab?.url;
  } else {
    payload = await detectActiveTabInfo(tab);
  }

  if (!payload || !payload.pdfUrl) {
    notifyUser('未在当前页面或链接识别到 PDF 地址。');
    return;
  }

  const res = await enqueueImportJob({
    ...payload,
    folderId: cfg.lastFolderId || null,
  });
  if (!res.ok) {
    notifyUser(res.error || '导入失败');
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return false;

  if (message.type === 'PING_FOXREADER') {
    void pingFoxReader().then(sendResponse);
    return true;
  }
  if (message.type === 'LIST_FOLDERS') {
    void listFolders().then(sendResponse);
    return true;
  }
  if (message.type === 'DETECT_ACTIVE_TAB') {
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) =>
      detectActiveTabInfo(tab).then((info) => sendResponse({ ok: true, info })),
    );
    return true;
  }
  if (message.type === 'GET_JOBS_STATE') {
    void ensureSessionJobsLoaded().then(() => sendResponse({ ok: true, ...getJobsSnapshot() }));
    return true;
  }
  if (message.type === 'ENQUEUE_IMPORT') {
    void enqueueImportJob(message.payload)
      .then(sendResponse)
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }
  if (message.type === 'IMPORT_PDF') {
    void importPdfToFoxReader(message.payload)
      .then(sendResponse)
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }
  return false;
});
