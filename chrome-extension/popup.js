const statusBadge = document.getElementById('statusBadge');
const pairSection = document.getElementById('pairSection');
const mainSection = document.getElementById('mainSection');
const tokenInput = document.getElementById('tokenInput');
const saveTokenBtn = document.getElementById('saveTokenBtn');
const paperTitleInput = document.getElementById('paperTitle');
const pdfUrlInput = document.getElementById('pdfUrlInput');
const metaChips = document.getElementById('metaChips');
const folderSelect = document.getElementById('folderSelect');
const importBtn = document.getElementById('importBtn');
const feedbackBox = document.getElementById('feedbackBox');
const toggleConfigBtn = document.getElementById('toggleConfigBtn');
const refreshBtn = document.getElementById('refreshBtn');
const configPanel = document.getElementById('configPanel');
const configPortInput = document.getElementById('configPortInput');
const configTokenInput = document.getElementById('configTokenInput');
const saveConfigBtn = document.getElementById('saveConfigBtn');

let detectedInfo = null;

function setBadge(kind, text) {
  statusBadge.className = `badge ${kind}`;
  statusBadge.textContent = text;
}

function showFeedback(kind, text) {
  if (!text) {
    feedbackBox.className = 'feedback hidden';
    feedbackBox.textContent = '';
    return;
  }
  feedbackBox.className = `feedback ${kind}`;
  feedbackBox.textContent = text;
}

function renderFolderOptions(folders, selectedFolderId) {
  folderSelect.innerHTML = '';
  const rootOpt = document.createElement('option');
  rootOpt.value = '';
  rootOpt.textContent = '未分类';
  folderSelect.appendChild(rootOpt);

  const childrenMap = new Map();
  const byId = new Map();
  for (const f of folders || []) {
    byId.set(f.id, f);
    const parentKey = f.parentId || '__root__';
    if (!childrenMap.has(parentKey)) childrenMap.set(parentKey, []);
    childrenMap.get(parentKey).push(f);
  }

  const walk = (parentKey, depth) => {
    const items = childrenMap.get(parentKey) || [];
    for (const item of items) {
      const opt = document.createElement('option');
      opt.value = item.id;
      const prefix = depth > 0 ? `${'　'.repeat(depth)}└ ` : '';
      opt.textContent = `${prefix}${item.name}`;
      folderSelect.appendChild(opt);
      walk(item.id, depth + 1);
    }
  };

  walk('__root__', 0);
  if (selectedFolderId && byId.has(selectedFolderId)) {
    folderSelect.value = selectedFolderId;
  } else {
    folderSelect.value = '';
  }
}

function renderMetaChips(info) {
  metaChips.innerHTML = '';
  const labels = [];
  if (info?.authors) labels.push(info.authors.split(',')[0]);
  if (info?.year) labels.push(String(info.year));
  if (info?.arxivId) labels.push(`arXiv:${info.arxivId}`);
  if (info?.doi) labels.push(`DOI:${info.doi}`);
  if (info?.venue) labels.push(info.venue);

  if (labels.length === 0) {
    metaChips.classList.add('hidden');
    return;
  }
  for (const text of labels) {
    const span = document.createElement('span');
    span.className = 'chip';
    span.textContent = text;
    metaChips.appendChild(span);
  }
  metaChips.classList.remove('hidden');
}

async function loadPopup() {
  showFeedback('', '');
  setBadge('badge-muted', '检查连接中...');

  const stored = await chrome.storage.local.get(['port', 'token', 'lastFolderId']);
  const port = Number.isInteger(stored.port) && stored.port > 0 ? stored.port : 24861;
  configPortInput.value = String(port);
  configTokenInput.value = stored.token || '';

  const [pingRes, detectRes] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'PING_FOXREADER' }),
    chrome.runtime.sendMessage({ type: 'DETECT_ACTIVE_TAB' }),
  ]);

  detectedInfo = detectRes?.info || null;
  if (detectedInfo) {
    paperTitleInput.value = detectedInfo.title || '';
    pdfUrlInput.value = detectedInfo.pdfUrl || '';
    renderMetaChips(detectedInfo);
  } else {
    paperTitleInput.value = '';
    pdfUrlInput.value = '';
    renderMetaChips(null);
  }

  if (!pingRes?.ok) {
    setBadge('badge-err', '未连接 FoxReader');
    pairSection.classList.add('hidden');
    mainSection.classList.add('hidden');
    showFeedback('feedback-err', pingRes?.error || '请先启动本地 FoxReader 桌面端。');
    return;
  }

  const foldersRes = await chrome.runtime.sendMessage({ type: 'LIST_FOLDERS' });
  if (foldersRes?.authError) {
    setBadge('badge-err', '需要配对');
    pairSection.classList.remove('hidden');
    mainSection.classList.add('hidden');
    tokenInput.focus();
    return;
  }

  if (!foldersRes?.ok) {
    setBadge('badge-err', '连接异常');
    pairSection.classList.add('hidden');
    mainSection.classList.remove('hidden');
    showFeedback('feedback-err', foldersRes?.error || '读取 FoxReader 文件夹列表失败。');
    return;
  }

  setBadge('badge-ok', `已连接 v${pingRes.version || ''}`);
  pairSection.classList.add('hidden');
  mainSection.classList.remove('hidden');
  renderFolderOptions(foldersRes.folders || [], stored.lastFolderId || '');

  if (!pdfUrlInput.value.trim()) {
    showFeedback('feedback-info', '当前页面未自动识别到 PDF 链接，可手动粘贴 PDF URL 后导入。');
  }
}

saveTokenBtn.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  if (!token) {
    showFeedback('feedback-err', '请先粘贴从 FoxReader 设置中复制的配对码。');
    return;
  }
  await chrome.storage.local.set({ token });
  await loadPopup();
});

saveConfigBtn.addEventListener('click', async () => {
  const portNum = Number.parseInt(configPortInput.value, 10);
  const port = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535 ? portNum : 24861;
  const token = configTokenInput.value.trim();
  await chrome.storage.local.set({ port, token });
  configPanel.classList.add('hidden');
  await loadPopup();
});

folderSelect.addEventListener('change', () => {
  void chrome.storage.local.set({ lastFolderId: folderSelect.value });
});

toggleConfigBtn.addEventListener('click', () => {
  configPanel.classList.toggle('hidden');
});

refreshBtn.addEventListener('click', () => {
  void loadPopup();
});

importBtn.addEventListener('click', async () => {
  const pdfUrl = pdfUrlInput.value.trim();
  if (!pdfUrl) {
    showFeedback('feedback-err', '请填写有效的 PDF 下载地址。');
    return;
  }

  importBtn.disabled = true;
  importBtn.textContent = '正在抓取并导入...';
  showFeedback('', '');

  try {
    const folderId = folderSelect.value || null;
    await chrome.storage.local.set({ lastFolderId: folderSelect.value });

    const res = await chrome.runtime.sendMessage({
      type: 'IMPORT_PDF',
      payload: {
        ...(detectedInfo || {}),
        pdfUrl,
        title: paperTitleInput.value.trim(),
        folderId,
      },
    });

    if (res?.authError) {
      await loadPopup();
      showFeedback('feedback-err', res.error || '配对码失效，请重新输入。');
      return;
    }

    if (!res?.ok) {
      showFeedback('feedback-err', res?.error || '导入失败。');
      return;
    }

    if (res.status === 'duplicate') {
      showFeedback('feedback-info', `库中已存在该论文（SHA-256 去重）：${res.paper?.title || ''}`);
    } else {
      showFeedback('feedback-ok', `已成功导入 FoxReader：${res.paper?.title || ''}`);
    }
  } finally {
    importBtn.disabled = false;
    importBtn.textContent = '一键导入到 FoxReader';
  }
});

void loadPopup();
