const DEFAULT_PORT = 24861;
const CONTEXT_MENU_ID = 'foxreader-import-pdf';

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

function hasPdfMagicHeader(buffer) {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 1024));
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

async function fetchPdfInPage(tabId, pdfUrl) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func: async (targetUrl) => {
      const res = await fetch(targetUrl, { credentials: 'include' });
      if (!res.ok) {
        return { ok: false, status: res.status };
      }
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      return { ok: true, base64: btoa(binary) };
    },
    args: [pdfUrl],
  });

  const payload = results?.[0]?.result;
  if (!payload?.ok || !payload.base64) {
    return null;
  }
  const bin = atob(payload.base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out.buffer;
}

async function fetchPdfBytes(pdfUrl, tabId, tabUrl) {
  let buffer = null;
  let lastStatus = 0;

  try {
    const res = await fetch(pdfUrl, { credentials: 'include' });
    lastStatus = res.status;
    if (res.ok) {
      const candidate = await res.arrayBuffer();
      if (hasPdfMagicHeader(candidate)) {
        buffer = candidate;
      }
    }
  } catch {
    // Fall back to in-page fetch below if same-origin tab is available
  }

  if (!buffer && tabId && tabUrl) {
    try {
      const pdfOrigin = new URL(pdfUrl).origin;
      const tabOrigin = new URL(tabUrl).origin;
      if (pdfOrigin === tabOrigin) {
        const candidate = await fetchPdfInPage(tabId, pdfUrl);
        if (candidate && hasPdfMagicHeader(candidate)) {
          buffer = candidate;
        }
      }
    } catch {
      // Ignore in-page fallback failure
    }
  }

  if (!buffer) {
    if (lastStatus === 401 || lastStatus === 403) {
      throw new Error(`目标站点拒绝访问 (HTTP ${lastStatus})，请先在当前标签页完成登录或直接打开 PDF 页面再试。`);
    }
    throw new Error('未能获取到有效的 PDF 内容（可能被登录页、验证页或反爬拦截）。');
  }

  return buffer;
}

async function importPdfToFoxReader(payload) {
  const cfg = await getConfig();
  if (!cfg.token) {
    return { ok: false, authError: true, error: '请先在插件中填入 FoxReader 配对码。' };
  }

  const pdfUrl = (payload.pdfUrl || '').trim();
  if (!pdfUrl || (!pdfUrl.startsWith('http://') && !pdfUrl.startsWith('https://'))) {
    return { ok: false, error: '未识别到有效的 PDF 下载地址（仅支持 http/https 链接）。' };
  }

  const pdfBuffer = await fetchPdfBytes(pdfUrl, payload.tabId, payload.tabUrl);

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

  const res = await fetch(`${getBaseUrl(cfg.port)}/api/import`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/pdf',
      'X-FoxReader-Token': cfg.token,
      'X-FoxReader-Meta': encodeMetaHeader(meta),
    },
    body: pdfBuffer,
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return { ok: false, authError: true, error: data.error || '配对码无效，请重新从 FoxReader 设置中复制。' };
  }
  if (!res.ok || !data.ok) {
    return { ok: false, error: data.error || `导入失败 (HTTP ${res.status})` };
  }
  return data;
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
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'FoxReader Connector',
      message: '未在当前页面或链接识别到 PDF 地址。',
    });
    return;
  }

  try {
    const result = await importPdfToFoxReader({
      ...payload,
      folderId: cfg.lastFolderId || null,
    });
    const msg = result.ok
      ? result.status === 'duplicate'
        ? `库中已存在（已去重）：${result.paper?.title || payload.fileName}`
        : `已导入到 FoxReader：${result.paper?.title || payload.fileName}`
      : result.error || '导入失败';
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'FoxReader Connector',
      message: msg,
    });
  } catch (err) {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'FoxReader Connector',
      message: err instanceof Error ? err.message : String(err),
    });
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
