import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  FolderOpen,
  AlertTriangle,
  CheckCircle2,
  Info,
  Plus,
  ShieldAlert,
  RefreshCw,
  ExternalLink,
  Loader2,
  Mail,
  Copy,
  Check,
  Download,
  Sparkles,
  Quote,
  Puzzle,
  Bot,
  Eye,
  EyeOff,
  Trash2,
  Pencil,
} from 'lucide-react';
import type {
  ConnectorStatusInfo,
  DataDirLockInfo,
  DownloadUpdateInput,
  EnrichPaperOnlineInput,
  EnrichPaperOnlineResult,
  Folder,
  LlmListModelsResult,
  LlmProfile,
  LlmSettingsState,
  LlmTestResult,
  Paper,
  PaperStatus,
  SaveLlmProfileInput,
  Tag,
  UpdateCheckResult,
  UpdateDownloadState,
  UpdateInstallMode,
  UpdatePaperMetadataInput,
} from '../../shared/types';
import { buildBibtexFromPaper } from '../../shared/bibtex';
import { buildChatCompletionsUrl } from '../../shared/llmUrl';

export interface ToastMessage {
  id: string;
  kind: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 max-w-sm pointer-events-none">
      {toasts.map((toast) => {
        const tone =
          toast.kind === 'error'
            ? 'bg-red-50 border-red-200 text-red-900'
            : toast.kind === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : toast.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-white border-slate-200 text-slate-800';
        const Icon =
          toast.kind === 'error' || toast.kind === 'warning'
            ? AlertTriangle
            : toast.kind === 'success'
              ? CheckCircle2
              : Info;
        return (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 shadow-lg text-sm ${tone}`}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1 leading-snug">{toast.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="opacity-60 hover:opacity-100 p-0.5"
              aria-label="关闭通知"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = '确认',
  danger = false,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100">
          <h3 className="font-semibold text-slate-900 text-sm">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="text-slate-400 hover:text-slate-600 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="px-5 py-4 text-sm text-slate-600 leading-relaxed whitespace-pre-line">
          {message}
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-slate-50 border-t border-slate-100">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium text-white transition ${
              danger ? 'bg-red-600 hover:bg-red-700' : 'bg-violet-600 hover:bg-violet-700'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function MetadataModal({
  paper,
  folders,
  availableTags,
  onClose,
  onSave,
  onEnrichOnlineWithHints,
  onCopyText,
}: {
  paper: Paper | null;
  folders: Folder[];
  availableTags: Tag[];
  onClose: () => void;
  onSave: (paperId: string, input: UpdatePaperMetadataInput, tagNames: string[]) => Promise<void>;
  onEnrichOnlineWithHints?: (input: EnrichPaperOnlineInput) => Promise<EnrichPaperOnlineResult>;
  onCopyText?: (text: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [authors, setAuthors] = useState('');
  const [affiliations, setAffiliations] = useState('');
  const [year, setYear] = useState('');
  const [venue, setVenue] = useState('');
  const [doi, setDoi] = useState('');
  const [arxivId, setArxivId] = useState('');
  const [bibtex, setBibtex] = useState('');
  const [status, setStatus] = useState<PaperStatus>('unread');
  const [folderId, setFolderId] = useState<string>('');
  const [tagNames, setTagNames] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [fetchingOnline, setFetchingOnline] = useState(false);
  const [enrichHintMsg, setEnrichHintMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!paper) return;
    setTitle(paper.title);
    setAuthors(paper.authors);
    setAffiliations(paper.affiliations ?? '');
    setYear(paper.year !== null ? String(paper.year) : '');
    setVenue(paper.venue ?? '');
    setDoi(paper.doi ?? '');
    setArxivId(paper.arxivId ?? '');
    setBibtex(paper.bibtex ?? '');
    setStatus(paper.status);
    setFolderId(paper.folderId ?? '');
    setTagNames(paper.tags.map((t) => t.name));
    setTagInput('');
    setEnrichHintMsg(null);
  }, [paper]);

  if (!paper) return null;

  const parseFormYear = (): number | null => {
    const parsedYear = year.trim() === '' ? null : Number.parseInt(year.trim(), 10);
    return parsedYear !== null && Number.isFinite(parsedYear) ? parsedYear : null;
  };

  const handleEnrichInModal = async () => {
    if (!onEnrichOnlineWithHints) return;
    setFetchingOnline(true);
    setEnrichHintMsg(null);
    try {
      const res = await onEnrichOnlineWithHints({
        titleHint: title.trim() || paper.title,
        doiHint: doi.trim() || undefined,
        arxivIdHint: arxivId.trim() || undefined,
      });
      if (!res.matched) {
        setEnrichHintMsg(res.error || '未能联网匹配到文献，请检查标题、DOI 或 arXiv ID。');
        return;
      }
      if (res.title) setTitle(res.title);
      if (res.authors) setAuthors(res.authors);
      if (res.affiliations) setAffiliations(res.affiliations);
      if (res.year !== undefined && res.year !== null) setYear(String(res.year));
      if (res.venue) setVenue(res.venue);
      if (res.doi) setDoi(res.doi);
      if (res.arxivId) setArxivId(res.arxivId);
      if (res.bibtex) setBibtex(res.bibtex);
      setEnrichHintMsg(`已从 ${res.source || 'OpenAlex'} 填入元数据与 BibTeX（记得点击下方保存）`);
    } catch (err) {
      setEnrichHintMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setFetchingOnline(false);
    }
  };

  const handleRegenerateBibtex = () => {
    const generated = buildBibtexFromPaper({
      title: title.trim() || paper.title,
      authors: authors.trim(),
      year: parseFormYear(),
      venue: venue.trim(),
      doi: doi.trim(),
      arxivId: arxivId.trim(),
    });
    setBibtex(generated);
  };

  const handleCopyModalBibtex = () => {
    const content =
      bibtex.trim() ||
      buildBibtexFromPaper({
        title: title.trim() || paper.title,
        authors: authors.trim(),
        year: parseFormYear(),
        venue: venue.trim(),
        doi: doi.trim(),
        arxivId: arxivId.trim(),
      });
    if (onCopyText) {
      onCopyText(content);
    } else {
      void navigator.clipboard.writeText(content);
    }
  };

  const addTagName = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!tagNames.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setTagNames((prev) => [...prev, clean]);
    }
    setTagInput('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const pendingTag = tagInput.trim();
      const finalTags =
        pendingTag && !tagNames.some((t) => t.toLowerCase() === pendingTag.toLowerCase())
          ? [...tagNames, pendingTag]
          : tagNames;
      await onSave(
        paper.id,
        {
          title: title.trim() || paper.title,
          authors: authors.trim(),
          affiliations: affiliations.trim(),
          year: parseFormYear(),
          venue: venue.trim(),
          doi: doi.trim(),
          arxivId: arxivId.trim(),
          bibtex: bibtex.trim(),
          status,
          folderId: folderId === '' ? null : folderId,
        },
        finalTags,
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
          <h3 className="font-semibold text-slate-900 text-sm">编辑论文元数据与引用</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm overflow-y-auto">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">论文标题</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">作者</label>
              <input
                type="text"
                placeholder="例如：Vaswani, Shazeer"
                value={authors}
                onChange={(e) => setAuthors(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">年份</label>
              <input
                type="number"
                min={1900}
                max={2100}
                placeholder="2024"
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">作者机构 / 单位</label>
            <input
              type="text"
              placeholder="多个机构请用分号 ; 分隔，例如：Tsinghua University; Peking University"
              value={affiliations}
              onChange={(e) => setAffiliations(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">期刊 / 会议（Venue）</label>
            <input
              type="text"
              placeholder="例如：NeurIPS / IEEE Transactions on Pattern Analysis..."
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
          </div>

          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">DOI</label>
                <input
                  type="text"
                  placeholder="例如：10.18653/v1/2024.emnlp-main.12"
                  value={doi}
                  onChange={(e) => setDoi(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">arXiv ID</label>
                <input
                  type="text"
                  placeholder="例如：2405.12345"
                  value={arxivId}
                  onChange={(e) => setArxivId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
                />
              </div>
            </div>
            {onEnrichOnlineWithHints && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={fetchingOnline}
                  onClick={() => void handleEnrichInModal()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-200 bg-violet-50 hover:bg-violet-100 text-xs font-medium text-violet-700 disabled:opacity-50 transition"
                >
                  {fetchingOnline ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {fetchingOnline ? '查询中...' : '按 DOI / arXiv / 标题联网补全'}
                </button>
                {enrichHintMsg && (
                  <span className="text-[11px] text-slate-500 truncate">{enrichHintMsg}</span>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">阅读状态</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as PaperStatus)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              >
                <option value="unread">未读</option>
                <option value="reading">在读</option>
                <option value="read">已读</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">所属文件夹</label>
              <select
                value={folderId}
                onChange={(e) => setFolderId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              >
                <option value="">未分类</option>
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-600">标签</label>
            <div className="flex flex-wrap gap-1.5">
              {tagNames.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2.5 py-0.5 text-xs text-violet-700"
                >
                  #{name}
                  <button
                    type="button"
                    onClick={() => setTagNames((prev) => prev.filter((t) => t !== name))}
                    className="hover:text-violet-950"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="输入新标签后回车或点击添加..."
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTagName(tagInput);
                  }
                }}
                className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
              <button
                type="button"
                onClick={() => addTagName(tagInput)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                添加
              </button>
            </div>
            {availableTags.some((t) => !tagNames.some((n) => n.toLowerCase() === t.name.toLowerCase())) && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[11px] text-slate-400">已有标签：</span>
                {availableTags
                  .filter((t) => !tagNames.some((n) => n.toLowerCase() === t.name.toLowerCase()))
                  .map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => addTagName(t.name)}
                      className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600 hover:border-violet-300 hover:text-violet-700 transition"
                    >
                      + {t.name}
                    </button>
                  ))}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-600">BibTeX 引用条目</label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleRegenerateBibtex}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] text-slate-600 transition"
                >
                  <RefreshCw className="w-3 h-3" />
                  按当前字段生成
                </button>
                <button
                  type="button"
                  onClick={handleCopyModalBibtex}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] text-slate-600 transition"
                >
                  <Quote className="w-3 h-3" />
                  复制
                </button>
              </div>
            </div>
            <textarea
              rows={5}
              value={bibtex}
              onChange={(e) => setBibtex(e.target.value)}
              placeholder="@article{...}（留空将在复制或批量导出时自动按当前元数据生成）"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-[11px] font-mono text-slate-700 leading-relaxed focus:bg-white focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
          </div>

          <div className="rounded-lg bg-slate-50 border border-slate-200/80 px-3 py-2 text-[11px] text-slate-500 space-y-0.5">
            <div className="truncate">原始文件名：{paper.fileName}</div>
            <div className="font-mono truncate">SHA-256：{paper.sha256}</div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-slate-50 border-t border-slate-100 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-1.5 rounded-lg text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-60 transition"
          >
            {saving ? '保存中...' : '保存'}
          </button>
        </div>
      </form>
    </div>
  );
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function renderInlineFormattedText(text: string): React.ReactNode {
  const cleaned = text.replace(/\*\*(.+?)\*\*/g, '$1');
  const parts = cleaned.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={idx}
          className="rounded bg-violet-50 px-1 py-0.5 font-mono text-[10px] text-violet-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function ReleaseNotesPreview({ notes }: { notes: string }) {
  const lines = notes.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length === 0) return null;

  return (
    <div className="rounded-md border border-violet-200/80 bg-white/85 px-3 py-2 space-y-1 max-h-36 overflow-y-auto">
      <div className="text-[11px] font-semibold text-violet-900">本次更新内容</div>
      <div className="space-y-1 text-[11px] leading-relaxed text-slate-700">
        {lines.map((line, idx) => {
          const trimmed = line.trim();
          const hMatch = /^#{2,4}\s+(.+)$/.exec(trimmed);
          if (hMatch) {
            return (
              <div key={idx} className="font-semibold text-slate-800 pt-1 first:pt-0">
                {hMatch[1]}
              </div>
            );
          }
          const bMatch = /^[-*]\s+(.+)$/.exec(trimmed);
          if (bMatch) {
            return (
              <div key={idx} className="flex items-start gap-1.5 pl-0.5">
                <span className="mt-[6px] h-1 w-1 rounded-full bg-violet-500 shrink-0" />
                <span className="flex-1 min-w-0">{renderInlineFormattedText(bMatch[1])}</span>
              </div>
            );
          }
          return (
            <p key={idx} className="text-slate-600">
              {renderInlineFormattedText(trimmed)}
            </p>
          );
        })}
      </div>
    </div>
  );
}

function getUpdateModeCopy(mode: UpdateInstallMode | undefined): {
  hint: string;
  downloadLabel: string;
  applyLabel: string;
} {
  if (mode === 'win-nsis') {
    return {
      hint: 'Windows 安装版支持应用内下载、SHA-256 校验并静默覆盖更新后自动重启。',
      downloadLabel: '下载并静默更新',
      applyLabel: '立即退出并静默安装',
    };
  }
  if (mode === 'win-portable') {
    return {
      hint: '当前为免安装便携版：需先关闭本程序后再用新版 .exe 替换旧文件（下载后可一键定位文件并退出）。',
      downloadLabel: '下载新版便携包',
      applyLabel: '定位新版并关闭当前程序',
    };
  }
  if (mode === 'mac-arm64' || mode === 'mac-x64') {
    return {
      hint: 'macOS 将按当前芯片架构下载 DMG 并校验 SHA-256，打开后拖入「应用程序」替换即可。',
      downloadLabel: '下载 DMG 安装包',
      applyLabel: '打开 DMG 安装镜像',
    };
  }
  return {
    hint: '当前为开发运行模式：可演练下载与 SHA-256 校验，不会覆盖本地开发环境。',
    downloadLabel: '下载更新包（演练）',
    applyLabel: '在文件夹中查看下载包',
  };
}

const LLM_PROVIDER_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  badge?: string;
  name: string;
  baseUrl: string;
  model: string;
  keyUrl: string;
  keyLinkLabel: string;
  guide: string;
}> = [
  {
    id: 'zhipu',
    label: '智谱 GLM-4-Flash',
    badge: '免费',
    name: '智谱 (免费)',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    keyLinkLabel: '去智谱免费领 Key',
    guide: '官方长期提供免费 glm-4-flash 模型，登录后新建 API Key 复制粘贴即可。',
  },
  {
    id: 'siliconflow',
    label: '硅基流动',
    badge: '免费模型',
    name: '硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
    keyLinkLabel: '去硅基流动领 Key',
    guide: '提供免费开源模型（如 Qwen2.5-7B）与新用户赠额，创建密钥粘贴即可。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    keyLinkLabel: '去 DeepSeek 创建 Key',
    guide: '科研阅读与推导性价比极高，支持 deepseek-chat 与 deepseek-reasoner。',
  },
  {
    id: 'qwen',
    label: '通义千问',
    name: '通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyUrl: 'https://bailian.console.aliyun.com/',
    keyLinkLabel: '去阿里云百炼获取 Key',
    guide: '在百炼控制台获取 API-KEY，支持 qwen-plus / qwen-max 等模型。',
  },
  {
    id: 'kimi',
    label: 'Kimi',
    name: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-128k',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    keyLinkLabel: '去 Moonshot 获取 Key',
    guide: '长上下文论文阅读稳定，在控制台创建 API Key 粘贴即可。',
  },
  {
    id: 'openai',
    label: 'OpenAI / 中转',
    name: 'OpenAI 兼容源',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyLinkLabel: 'OpenAI 密钥页',
    guide: '如使用 OneAPI / NewAPI 等中转站，只需把 Base URL 改为中转站地址即可。',
  },
  {
    id: 'ollama',
    label: 'Ollama 本地',
    badge: '免费离线',
    name: 'Ollama 本地',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'qwen2.5:14b',
    keyUrl: 'https://ollama.com/download',
    keyLinkLabel: '下载 Ollama',
    guide: '纯本地运行无需 API Key；本机启动 Ollama 并拉取模型后直接保存即可。',
  },
];

function LlmSettingsSection({
  llmSettings,
  sectionRef,
  onSaveLlmProfile,
  onDeleteLlmProfile,
  onSetActiveLlmProfile,
  onTestLlmProfile,
  onFetchLlmModels,
  onOpenExternalUrl,
}: {
  llmSettings: LlmSettingsState;
  sectionRef: React.RefObject<HTMLDivElement | null>;
  onSaveLlmProfile: (input: SaveLlmProfileInput) => Promise<void>;
  onDeleteLlmProfile: (profileId: string) => Promise<void>;
  onSetActiveLlmProfile: (profileId: string) => Promise<void>;
  onTestLlmProfile: (input: {
    profileId?: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
  }) => Promise<LlmTestResult>;
  onFetchLlmModels: (input: {
    profileId?: string;
    baseUrl: string;
    apiKey?: string;
  }) => Promise<LlmListModelsResult>;
  onOpenExternalUrl: (url: string) => Promise<void>;
}) {
  const [editorOpen, setEditorOpen] = useState(llmSettings.profiles.length === 0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('zhipu');
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [model, setModel] = useState('');
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [modelFilter, setModelFilter] = useState('');
  const [showAllModels, setShowAllModels] = useState(false);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const editingProfile: LlmProfile | null = editingId
    ? llmSettings.profiles.find((p) => p.id === editingId) ?? null
    : null;

  useEffect(() => {
    if (llmSettings.profiles.length === 0 && !editorOpen) {
      setEditorOpen(true);
    }
  }, [llmSettings.profiles.length, editorOpen]);

  const openNewEditor = () => {
    setEditingId(null);
    setSelectedPresetId('zhipu');
    setName('');
    setBaseUrl('');
    setApiKey('');
    setClearApiKey(false);
    setShowKey(false);
    setModel('');
    setFetchedModels([]);
    setModelFilter('');
    setShowAllModels(false);
    setFeedback(null);
    setEditorOpen(true);
  };

  const openEditEditor = (profile: LlmProfile) => {
    setEditingId(profile.id);
    const matchedPreset = LLM_PROVIDER_PRESETS.find((pr) =>
      profile.baseUrl.toLowerCase().includes(new URL(pr.baseUrl).hostname.toLowerCase()),
    );
    setSelectedPresetId(matchedPreset?.id ?? '');
    setName(profile.name);
    setBaseUrl(profile.baseUrl);
    setApiKey('');
    setClearApiKey(false);
    setShowKey(false);
    setModel(profile.model);
    setFetchedModels([]);
    setModelFilter('');
    setShowAllModels(false);
    setFeedback(null);
    setEditorOpen(true);
  };

  const applyPreset = (preset: (typeof LLM_PROVIDER_PRESETS)[number]) => {
    setSelectedPresetId(preset.id);
    if (!editingId) {
      setName(preset.name);
      setBaseUrl(preset.baseUrl);
      setModel(preset.model);
    } else {
      if (!name.trim()) setName(preset.name);
      setBaseUrl(preset.baseUrl);
      if (!model.trim()) setModel(preset.model);
    }
    setFetchedModels([]);
    setModelFilter('');
    setShowAllModels(false);
    setFeedback(null);
  };

  const handleOpenPresetKeyUrl = async (url: string) => {
    try {
      await onOpenExternalUrl(url);
    } catch (err) {
      try {
        await navigator.clipboard.writeText(url);
        setFeedback({
          ok: false,
          text: `未能自动唤起默认浏览器，已将网址复制到剪贴板：${url}`,
        });
      } catch {
        setFeedback({
          ok: false,
          text: `打开链接失败（请手动访问 ${url}）：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  };

  const activePreset = LLM_PROVIDER_PRESETS.find((p) => p.id === selectedPresetId) ?? null;

  const trimmedModelFilter = modelFilter.trim().toLowerCase();
  const matchingModels = trimmedModelFilter
    ? fetchedModels.filter((m) => m.toLowerCase().includes(trimmedModelFilter))
    : fetchedModels;
  const visibleModels = showAllModels ? matchingModels : matchingModels.slice(0, 40);

  let endpointPreview = '';
  let endpointError = '';
  if (baseUrl.trim()) {
    try {
      endpointPreview = buildChatCompletionsUrl(baseUrl);
    } catch (err) {
      endpointError = err instanceof Error ? err.message : 'URL 格式无效';
    }
  }

  const handleFetchModels = async () => {
    if (!baseUrl.trim()) {
      setFeedback({ ok: false, text: '请先填写 API Base URL。' });
      return;
    }
    setFetchingModels(true);
    setFeedback(null);
    try {
      const res = await onFetchLlmModels({
        profileId: editingId ?? undefined,
        baseUrl: baseUrl.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error || '拉取模型列表失败。' });
        return;
      }
      setFetchedModels(res.models);
      setModelFilter('');
      setShowAllModels(false);
      if (res.models.length > 0 && !model.trim()) {
        setModel(res.models[0]);
      }
      setFeedback({
        ok: true,
        text:
          res.models.length > 0
            ? `已拉取 ${res.models.length} 个可用模型，可在下方输入或点选。`
            : '接口未返回模型列表，请手动填写模型名称。',
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTest = async () => {
    if (!baseUrl.trim() || !model.trim()) {
      setFeedback({ ok: false, text: '请先填写 API Base URL 与模型名称。' });
      return;
    }
    setTesting(true);
    setFeedback(null);
    try {
      const res = await onTestLlmProfile({
        profileId: editingId ?? undefined,
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
      });
      if (res.ok) {
        setFeedback({
          ok: true,
          text: `连接成功 (${res.latencyMs}ms) · ${res.model || model.trim()}`,
        });
      } else {
        setFeedback({ ok: false, text: res.error || '连接测试失败。' });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    if (!name.trim() || !baseUrl.trim() || !model.trim()) {
      setFeedback({ ok: false, text: '请填写配置名称、API Base URL 与模型名称。' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveLlmProfile({
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(),
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        ...(clearApiKey ? { clearApiKey: true } : {}),
        setActive: true,
      });
      setEditorOpen(false);
      setEditingId(null);
      setApiKey('');
      setClearApiKey(false);
      setFeedback(null);
    } catch (err) {
      setFeedback({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div ref={sectionRef} className="pt-4 border-t border-slate-100 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Bot className="w-3.5 h-3.5 text-violet-600 shrink-0" />
          <span className="text-xs font-medium text-slate-700">AI 大模型 API 源配置</span>
        </div>
        {!editorOpen && (
          <button
            type="button"
            onClick={openNewEditor}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-violet-200 bg-violet-50 text-[11px] font-medium text-violet-700 hover:bg-violet-100 transition"
          >
            <Plus className="w-3 h-3" />
            新增 API 源
          </button>
        )}
      </div>

      <p className="text-[11px] text-slate-500 leading-relaxed">
        支持所有 OpenAI 兼容协议接口（DeepSeek、硅基流动、通义千问、Kimi、API 中转站及本地 Ollama）。API Key 仅在本机加密保存，不会同步至网盘目录。
      </p>

      {llmSettings.profiles.length > 0 && (
        <div className="space-y-1.5">
          {llmSettings.profiles.map((p) => {
            const isActive = p.id === llmSettings.activeProfileId;
            return (
              <div
                key={p.id}
                className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 transition ${
                  isActive
                    ? 'border-violet-300 bg-violet-50/70'
                    : 'border-slate-200 bg-slate-50/60 hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void onSetActiveLlmProfile(p.id)}
                  className="flex-1 min-w-0 text-left"
                  title="点击切换为当前使用的 AI 模型源"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-medium text-slate-800 truncate">{p.name}</span>
                    {isActive && (
                      <span className="rounded-full bg-violet-600 px-1.5 py-0.2 text-[10px] font-medium text-white shrink-0">
                        当前使用
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                    {p.model} · {p.baseUrl}
                    {p.hasApiKey ? ` · ${p.apiKeyMasked}` : ' · 无 Key'}
                  </div>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    title="编辑配置"
                    onClick={() => openEditEditor(p)}
                    className="p-1.5 rounded border border-slate-200 bg-white text-slate-500 hover:text-violet-700 hover:border-violet-300 transition"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="删除配置"
                    onClick={() => void onDeleteLlmProfile(p.id)}
                    className="p-1.5 rounded border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 transition"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editorOpen && (
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-800">
              {editingProfile ? `编辑 API 源：${editingProfile.name}` : '添加 API 源'}
            </span>
            {llmSettings.profiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setEditorOpen(false);
                  setEditingId(null);
                  setFeedback(null);
                }}
                className="text-[11px] text-slate-500 hover:text-slate-800"
              >
                收起
              </button>
            )}
          </div>

          <div className="rounded-lg border border-violet-200/80 bg-violet-50/70 px-3 py-2 text-[11px] text-violet-900 leading-relaxed">
            <strong>新手 3 步上手：</strong>① 点下方平台（推荐带「免费」标签的智谱或硅基流动）自动填好地址 → ② 点右侧链接复制 <code className="text-violet-700">sk-...</code> 密钥粘贴 → ③ 点「测试连接」通过后「保存并启用」。
          </div>

          <div className="flex flex-wrap gap-1.5">
            {LLM_PROVIDER_PRESETS.map((preset) => {
              const selected = selectedPresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] transition ${
                    selected
                      ? 'border-violet-400 bg-violet-100 text-violet-900 font-medium'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-violet-300 hover:text-violet-700'
                  }`}
                >
                  <span>{preset.label}</span>
                  {preset.badge && (
                    <span className="rounded bg-emerald-100 px-1 py-0.2 text-[9.5px] font-semibold text-emerald-700">
                      {preset.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {activePreset && (
            <div className="rounded-lg border border-slate-200/80 bg-white px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] text-slate-600">
              <span className="leading-relaxed min-w-0">{activePreset.guide}</span>
              <button
                type="button"
                title={activePreset.keyUrl}
                onClick={() => void handleOpenPresetKeyUrl(activePreset.keyUrl)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-violet-200 bg-violet-50 text-[10.5px] font-medium text-violet-700 hover:bg-violet-100 shrink-0 transition"
              >
                <span>{activePreset.keyLinkLabel}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">配置名称</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如 DeepSeek"
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">API Key（本地 Ollama 可留空）</label>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    if (e.target.value.trim()) setClearApiKey(false);
                  }}
                  placeholder={
                    editingProfile?.hasApiKey && !clearApiKey
                      ? `已保存 (${editingProfile.apiKeyMasked})，留空不变`
                      : 'sk-...'
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  title={showKey ? '隐藏密钥' : '显示密钥'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              {editingProfile?.hasApiKey && !apiKey && !clearApiKey && (
                <button
                  type="button"
                  onClick={() => setClearApiKey(true)}
                  className="mt-1 text-[10px] text-slate-400 hover:text-rose-600"
                >
                  清除已保存密钥
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              API Base URL（结尾加 <code className="text-violet-700">#</code> 可强制锁定原始路径）
            </label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.deepseek.com/v1"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
            {(endpointPreview || endpointError) && (
              <div className={`mt-1 text-[10px] font-mono truncate ${endpointError ? 'text-amber-700' : 'text-slate-400'}`}>
                {endpointError || `请求地址：${endpointPreview}`}
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[11px] font-medium text-slate-600">模型名称 (Model)</label>
              <button
                type="button"
                disabled={fetchingModels}
                onClick={() => void handleFetchModels()}
                className="inline-flex items-center gap-1 text-[11px] text-violet-700 hover:underline disabled:opacity-50"
              >
                {fetchingModels && <Loader2 className="w-3 h-3 animate-spin" />}
                {fetchingModels ? '拉取中...' : '拉取模型列表'}
              </button>
            </div>
            <input
              type="text"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="例如 deepseek-chat / gpt-4o / qwen-plus"
              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-violet-500/30 focus:border-violet-500"
            />
            {fetchedModels.length > 0 && (
              <div className="mt-2 space-y-1.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={modelFilter}
                    onChange={(e) => {
                      setModelFilter(e.target.value);
                      setShowAllModels(false);
                    }}
                    placeholder={`筛选已拉取的 ${fetchedModels.length} 个模型（如 qwen / deepseek）...`}
                    className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-mono text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-violet-400"
                  />
                  {modelFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setModelFilter('');
                        setShowAllModels(false);
                      }}
                      className="text-[10.5px] text-slate-500 hover:text-slate-800 shrink-0"
                    >
                      清空
                    </button>
                  )}
                </div>
                {matchingModels.length > 0 ? (
                  <>
                    <div className="flex flex-wrap gap-1 max-h-28 overflow-y-auto">
                      {visibleModels.map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setModel(m)}
                          className={`px-2 py-0.5 rounded border text-[10px] font-mono transition ${
                            model === m
                              ? 'border-violet-400 bg-violet-100 text-violet-900'
                              : 'border-slate-200 bg-white text-slate-600 hover:border-violet-300'
                          }`}
                        >
                          {m}
                        </button>
                      ))}
                    </div>
                    {matchingModels.length > 40 && (
                      <div className="flex items-center justify-between text-[10.5px] text-slate-500">
                        <span>
                          已显示 {visibleModels.length} / {matchingModels.length} 个匹配模型
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAllModels((v) => !v)}
                          className="text-violet-700 hover:underline"
                        >
                          {showAllModels ? '收起' : `展开全部 (${matchingModels.length})`}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="text-[10.5px] text-amber-700">
                    未找到包含「{modelFilter.trim()}」的模型，可直接在上方输入框手动填写。
                  </div>
                )}
              </div>
            )}
          </div>

          {feedback && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                feedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              {feedback.text}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 disabled:opacity-50 transition"
            >
              {testing && <Loader2 className="w-3 h-3 animate-spin" />}
              {testing ? '测试中...' : '测试连接'}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-violet-600 text-xs font-medium text-white hover:bg-violet-700 disabled:opacity-50 transition"
            >
              {saving ? '保存中...' : '保存并启用'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsModal({
  open,
  dataDir,
  appVersion,
  connectorStatus = null,
  llmSettings = { profiles: [], activeProfileId: null },
  focusSection = null,
  autoCheckNonce = 0,
  onClose,
  onSelectDataDir,
  onOpenDataDir,
  onResetConnectorToken,
  onSaveLlmProfile,
  onDeleteLlmProfile,
  onSetActiveLlmProfile,
  onTestLlmProfile,
  onFetchLlmModels,
  onCheckForUpdates,
  onDownloadUpdate,
  onCancelUpdateDownload,
  onApplyDownloadedUpdate,
  onSubscribeUpdateState,
  onOpenExternalUrl,
}: {
  open: boolean;
  dataDir: string;
  appVersion: string;
  connectorStatus?: ConnectorStatusInfo | null;
  llmSettings?: LlmSettingsState;
  focusSection?: 'llm' | null;
  autoCheckNonce?: number;
  onClose: () => void;
  onSelectDataDir: () => Promise<void>;
  onOpenDataDir: (subDir?: 'pdfs' | 'docs' | 'snapshots') => Promise<void>;
  onResetConnectorToken?: () => Promise<void>;
  onSaveLlmProfile?: (input: SaveLlmProfileInput) => Promise<void>;
  onDeleteLlmProfile?: (profileId: string) => Promise<void>;
  onSetActiveLlmProfile?: (profileId: string) => Promise<void>;
  onTestLlmProfile?: (input: {
    profileId?: string;
    baseUrl: string;
    model: string;
    apiKey?: string;
  }) => Promise<LlmTestResult>;
  onFetchLlmModels?: (input: {
    profileId?: string;
    baseUrl: string;
    apiKey?: string;
  }) => Promise<LlmListModelsResult>;
  onCheckForUpdates: () => Promise<UpdateCheckResult>;
  onDownloadUpdate: (input: DownloadUpdateInput) => Promise<UpdateDownloadState>;
  onCancelUpdateDownload: () => Promise<void>;
  onApplyDownloadedUpdate: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  onSubscribeUpdateState: (listener: (state: UpdateDownloadState) => void) => () => void;
  onOpenExternalUrl: (url: string) => Promise<void>;
}) {
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [downloadState, setDownloadState] = useState<UpdateDownloadState | null>(null);
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [resettingToken, setResettingToken] = useState(false);
  const lastAutoCheckNonceRef = useRef(0);
  const llmSectionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open && focusSection === 'llm') {
      requestAnimationFrame(() => {
        llmSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [open, focusSection]);

  useEffect(() => {
    if (!open) {
      setUpdateResult(null);
      setCheckingUpdate(false);
      setDownloadState(null);
      setApplyingUpdate(false);
      setCopiedEmail(false);
      setCopiedToken(false);
      setResettingToken(false);
      return;
    }
    const unsub = onSubscribeUpdateState((next) => {
      setDownloadState(next);
    });
    return unsub;
  }, [open, onSubscribeUpdateState]);

  const handleCheckUpdate = useCallback(async () => {
    setCheckingUpdate(true);
    setDownloadState(null);
    try {
      const res = await onCheckForUpdates();
      setUpdateResult(res);
    } finally {
      setCheckingUpdate(false);
    }
  }, [onCheckForUpdates]);

  useEffect(() => {
    if (open && autoCheckNonce > 0 && autoCheckNonce !== lastAutoCheckNonceRef.current) {
      lastAutoCheckNonceRef.current = autoCheckNonce;
      void handleCheckUpdate();
    }
  }, [open, autoCheckNonce, handleCheckUpdate]);

  if (!open) return null;

  const handleCopyEmail = async () => {
    await navigator.clipboard.writeText('lihuang@swufe.edu.cn');
    setCopiedEmail(true);
    setTimeout(() => setCopiedEmail(false), 1800);
  };

  const handleStartDownload = async () => {
    if (!updateResult?.assetName || !updateResult.assetUrl) return;
    const finalState = await onDownloadUpdate({
      assetName: updateResult.assetName,
      assetUrl: updateResult.assetUrl,
      checksumUrl: updateResult.checksumUrl,
    });
    setDownloadState(finalState);
  };

  const handleApplyUpdate = async () => {
    if (!downloadState?.filePath) return;
    setApplyingUpdate(true);
    try {
      const res = await onApplyDownloadedUpdate(downloadState.filePath);
      if (!res.ok) {
        setDownloadState((prev) => ({
          phase: 'error',
          assetName: prev?.assetName,
          downloadedBytes: prev?.downloadedBytes ?? 0,
          totalBytes: prev?.totalBytes ?? 0,
          percent: 0,
          error: res.error || '启动安装失败，请前往发布页手动下载。',
        }));
      }
    } finally {
      setApplyingUpdate(false);
    }
  };

  const modeCopy = getUpdateModeCopy(updateResult?.installMode);
  const isBusyDownloading =
    downloadState?.phase === 'downloading' || downloadState?.phase === 'verifying';

  const handleCopyToken = async () => {
    if (!connectorStatus?.token) return;
    try {
      await navigator.clipboard.writeText(connectorStatus.token);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleResetToken = async () => {
    if (!onResetConnectorToken || resettingToken) return;
    setResettingToken(true);
    try {
      await onResetConnectorToken();
    } finally {
      setResettingToken(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 shrink-0">
          <h3 className="font-semibold text-slate-900 text-sm">应用设置</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 space-y-5 text-sm overflow-y-auto">
          <div className="space-y-3">
            <p className="text-xs text-slate-600 leading-relaxed">
              FoxReader 将数据库（<code className="text-violet-700">library.db</code>）、只读 PDF 副本（
              <code className="text-violet-700">pdfs/</code>）与区域截图（
              <code className="text-violet-700">snapshots/</code>）集中保存在下方目录中。若需多机通过 OneDrive / 坚果云同步，仅需将此目录放入网盘，并确保单台设备退出且同步完成后再在另一台设备打开。
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">当前数据目录</label>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 break-all">
                {dataDir}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onOpenDataDir()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                打开数据目录
              </button>
              <button
                type="button"
                onClick={() => void onOpenDataDir('pdfs')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                打开 pdfs/
              </button>
              <button
                type="button"
                onClick={() => void onSelectDataDir()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 text-xs font-medium text-white hover:bg-violet-700 transition"
              >
                切换目录
              </button>
            </div>
          </div>

          {connectorStatus && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Puzzle className="w-3.5 h-3.5 text-violet-600 shrink-0" />
                  <span className="text-xs font-medium text-slate-700">Edge / Chrome 浏览器插件连接</span>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    connectorStatus.running
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {connectorStatus.running
                    ? `${connectorStatus.host}:${connectorStatus.port} 运行中`
                    : '未启动'}
                </span>
              </div>

              {connectorStatus.error && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                  {connectorStatus.error}
                </div>
              )}

              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700 truncate select-all">
                  {connectorStatus.token}
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyToken()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 shrink-0 transition"
                >
                  {copiedToken ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      <span className="text-emerald-700">已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制配对码</span>
                    </>
                  )}
                </button>
                {onResetConnectorToken && (
                  <button
                    type="button"
                    disabled={resettingToken}
                    onClick={() => void handleResetToken()}
                    title="重置配对码（旧配对码将立即失效）"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 shrink-0 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${resettingToken ? 'animate-spin' : ''}`} />
                    <span>重置</span>
                  </button>
                )}
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Edge 用户可直接在官方扩展商店搜索 <code className="text-violet-700">FoxReader Connector</code> 一键安装；Chrome 商店版本正在审核中，可先在 <code className="text-violet-700">chrome://extensions</code> 开启开发者模式加载扩展目录。安装后填入上方配对码即可一键抓取论文。
              </p>
            </div>
          )}

          {onSaveLlmProfile &&
            onDeleteLlmProfile &&
            onSetActiveLlmProfile &&
            onTestLlmProfile &&
            onFetchLlmModels && (
              <LlmSettingsSection
                llmSettings={llmSettings}
                sectionRef={llmSectionRef}
                onSaveLlmProfile={onSaveLlmProfile}
                onDeleteLlmProfile={onDeleteLlmProfile}
                onSetActiveLlmProfile={onSetActiveLlmProfile}
                onTestLlmProfile={onTestLlmProfile}
                onFetchLlmModels={onFetchLlmModels}
                onOpenExternalUrl={onOpenExternalUrl}
              />
            )}

          <div className="pt-4 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-700">版本与更新</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                  v{appVersion}
                </span>
              </div>
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => void handleCheckUpdate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 disabled:opacity-60 transition"
              >
                {checkingUpdate ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {checkingUpdate ? '正在检查...' : '检查更新'}
              </button>
            </div>

            {updateResult && (
              <div
                className={`rounded-lg border px-3 py-2.5 text-xs ${
                  updateResult.error
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : updateResult.hasUpdate
                      ? 'bg-violet-50 border-violet-200 text-violet-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                }`}
              >
                {updateResult.error ? (
                  <div className="flex items-center justify-between gap-2">
                    <span>{updateResult.error}</span>
                    <button
                      type="button"
                      onClick={() => void onOpenExternalUrl(updateResult.releaseUrl).catch(() => undefined)}
                      className="inline-flex items-center gap-1 underline shrink-0"
                    >
                      打开发布页
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                ) : updateResult.hasUpdate ? (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        发现新版本 <strong>v{updateResult.latestVersion}</strong>（当前 v{updateResult.currentVersion}）
                        {updateResult.assetSize ? (
                          <span className="ml-1.5 text-[11px] text-violet-700/80">
                            · {formatMb(updateResult.assetSize)}
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => void onOpenExternalUrl(updateResult.releaseUrl).catch(() => undefined)}
                        className="inline-flex items-center gap-1 text-[11px] text-violet-700 hover:underline shrink-0"
                      >
                        去 GitHub 下载
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>

                    <div className="text-[11px] text-violet-800/85 leading-relaxed">
                      {modeCopy.hint}
                    </div>

                    {updateResult.releaseNotes && (
                      <ReleaseNotesPreview notes={updateResult.releaseNotes} />
                    )}

                    {isBusyDownloading && downloadState ? (
                      <div className="space-y-1.5 rounded-md bg-white/80 border border-violet-200 p-2.5">
                        <div className="flex items-center justify-between text-[11px] text-slate-700">
                          <span>
                            {downloadState.phase === 'verifying'
                              ? '正在校验 SHA-256 完整性...'
                              : `正在下载 ${downloadState.assetName ?? ''}...`}
                          </span>
                          <span className="tabular-nums font-medium">
                            {downloadState.totalBytes > 0
                              ? `${formatMb(downloadState.downloadedBytes)} / ${formatMb(downloadState.totalBytes)} (${downloadState.percent}%)`
                              : formatMb(downloadState.downloadedBytes)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-violet-100 overflow-hidden">
                          <div
                            style={{
                              width: `${
                                downloadState.phase === 'verifying'
                                  ? 100
                                  : Math.max(4, downloadState.percent)
                              }%`,
                            }}
                            className="h-full bg-violet-600 transition-all duration-150"
                          />
                        </div>
                        {downloadState.phase === 'downloading' && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() => void onCancelUpdateDownload()}
                              className="px-2 py-0.5 rounded border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-100 transition"
                            >
                              取消下载
                            </button>
                          </div>
                        )}
                      </div>
                    ) : downloadState?.phase === 'ready' && downloadState.filePath ? (
                      <div className="rounded-md bg-emerald-50 border border-emerald-200 p-2.5 flex items-center justify-between gap-2 text-emerald-900">
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          <span>安装包已下载并校验通过</span>
                        </div>
                        <button
                          type="button"
                          disabled={applyingUpdate}
                          onClick={() => void handleApplyUpdate()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-60 shrink-0 transition"
                        >
                          {applyingUpdate ? '正在启动...' : modeCopy.applyLabel}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {downloadState?.phase === 'error' && downloadState.error && (
                          <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-800">
                            {downloadState.error}
                          </div>
                        )}
                        {downloadState?.phase === 'cancelled' && (
                          <div className="text-[11px] text-slate-500">已取消下载。</div>
                        )}
                        {updateResult.assetUrl && updateResult.assetName ? (
                          <button
                            type="button"
                            onClick={() => void handleStartDownload()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                            {downloadState?.phase === 'error' ? `重试${modeCopy.downloadLabel}` : modeCopy.downloadLabel}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void onOpenExternalUrl(updateResult.releaseUrl).catch(() => undefined)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-violet-600 text-white font-medium hover:bg-violet-700 transition"
                          >
                            前往下载
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <div>当前已是最新版本 v{updateResult.currentVersion}。</div>
                )}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-600 min-w-0">
              <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="font-medium text-slate-700 shrink-0">联系与反馈</span>
              <span className="font-mono text-slate-600 truncate select-text">lihuang@swufe.edu.cn</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 transition"
              >
                {copiedEmail ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>复制邮箱</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => void onOpenExternalUrl('https://github.com/minorfox/FoxReader').catch(() => undefined)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>GitHub</span>
              </button>
            </div>
          </div>
        </div>
        <div className="flex justify-end px-5 py-3 bg-slate-50 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

export function LockWarningModal({
  lockInfo,
  onAcknowledge,
  onQuit,
}: {
  lockInfo: DataDirLockInfo | null;
  onAcknowledge: () => Promise<void>;
  onQuit: () => Promise<void>;
}) {
  if (!lockInfo) return null;
  const startedText = new Date(lockInfo.startedAt).toLocaleString();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-md rounded-xl bg-white border border-amber-200 shadow-xl overflow-hidden">
        <div className="flex items-center gap-2 px-5 py-3.5 border-b border-amber-100 bg-amber-50/70">
          <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
          <h3 className="font-semibold text-slate-900 text-sm">检测到数据目录占用锁</h3>
        </div>
        <div className="p-5 space-y-3 text-xs text-slate-600 leading-relaxed">
          <p>
            当前数据目录中存在未释放的占用锁，可能另一台设备尚未退出 FoxReader 或 OneDrive 尚未完成同步：
          </p>
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 font-mono text-[11px] text-slate-700 space-y-1">
            <div>设备主机：{lockInfo.hostname}</div>
            <div>进程 PID：{lockInfo.pid}</div>
            <div>打开时间：{startedText}</div>
          </div>
          <p className="text-amber-800">
            为避免网盘产生数据库冲突副本（如 <code>library-冲突.db</code>），建议确认另一台设备已关闭且网盘同步完成后再继续。
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 px-5 py-3 bg-slate-50 border-t border-slate-100">
          <button
            type="button"
            onClick={() => void onQuit()}
            className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-200/70 transition"
          >
            退出应用
          </button>
          <button
            type="button"
            onClick={() => void onAcknowledge()}
            className="px-4 py-1.5 rounded-lg text-xs font-medium text-white bg-violet-600 hover:bg-violet-700 transition"
          >
            我已确认同步完成，继续使用
          </button>
        </div>
      </div>
    </div>
  );
}
