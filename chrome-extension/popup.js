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
const jobsSection = document.getElementById('jobsSection');
const jobsList = document.getElementById('jobsList');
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

function renderJobs(active = [], recent = []) {
  const combined = [...active, ...recent.slice(0, 3)];
  jobsList.innerHTML = '';

  if (combined.length === 0) {
    jobsSection.classList.add('hidden');
    return;
  }

  for (const job of combined) {
    const item = document.createElement('div');
    const stageClass =
      job.stage === 'done'
        ? 'job-done'
        : job.stage === 'duplicate'
          ? 'job-duplicate'
          : job.stage === 'error'
            ? 'job-error'
            : 'job-running';
    item.className = `job-item ${stageClass}`;

    const titleEl = document.createElement('div');
    titleEl.className = 'job-title';
    titleEl.textContent = job.paperTitle || job.title || job.fileName || 'paper.pdf';
    item.appendChild(titleEl);

    const statusEl = document.createElement('div');
    statusEl.className = 'job-status';
    statusEl.textContent = job.statusText || '';
    item.appendChild(statusEl);

    if (job.stage === 'downloading' || job.stage === 'uploading') {
      const track = document.createElement('div');
      track.className = 'job-progress-track';
      const bar = document.createElement('div');
      if (job.stage === 'uploading') {
        bar.className = 'job-progress-bar';
        bar.style.width = '100%';
      } else if (job.totalBytes > 0 && job.downloadedBytes > 0) {
        const pct = Math.min(100, Math.max(4, Math.round((job.downloadedBytes / job.totalBytes) * 100)));
        bar.className = 'job-progress-bar';
        bar.style.width = `${pct}%`;
      } else {
        bar.className = 'job-progress-bar indeterminate';
      }
      track.appendChild(bar);
      item.appendChild(track);
    }

    jobsList.appendChild(item);
  }

  jobsSection.classList.remove('hidden');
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

  const [pingRes, detectRes, jobsRes] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'PING_FOXREADER' }),
    chrome.runtime.sendMessage({ type: 'DETECT_ACTIVE_TAB' }),
    chrome.runtime.sendMessage({ type: 'GET_JOBS_STATE' }),
  ]);

  if (jobsRes?.ok) {
    renderJobs(jobsRes.active || [], jobsRes.recent || []);
  }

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

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'JOBS_UPDATED') {
    renderJobs(message.active || [], message.recent || []);
    const latest = message.recent?.[0];
    if (latest?.authError) {
      void loadPopup();
    }
  }
});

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
  importBtn.textContent = '正在加入后台任务...';
  showFeedback('', '');

  try {
    const folderId = folderSelect.value || null;
    await chrome.storage.local.set({ lastFolderId: folderSelect.value });

    const res = await chrome.runtime.sendMessage({
      type: 'ENQUEUE_IMPORT',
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
      showFeedback('feedback-err', res?.error || '加入后台任务失败。');
      return;
    }

    renderJobs(res.active || [], res.recent || []);
    showFeedback(
      'feedback-info',
      res.alreadyRunning
        ? '该 PDF 已在后台抓取中，可随时关闭弹窗继续浏览。'
        : '已转入后台静默抓取，可随时点击页面外部关闭弹窗，完成后会弹出通知。',
    );
  } finally {
    importBtn.disabled = false;
    importBtn.textContent = '一键导入到 FoxReader';
  }
});

void loadPopup();
