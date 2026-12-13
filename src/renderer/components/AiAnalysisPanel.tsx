import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from '../lib/markdownPipeline';
import {
  Bot,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Copy,
  ExternalLink,
  FilePlus2,
  Loader2,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { extractThinkBlocks } from '../../shared/llmUrl';
import { normalizeRichMarkdown, unwrapOuterMarkdownFence } from '../../shared/markdownNormalize';
import type {
  LlmSettingsState,
  LlmStreamEvent,
  Paper,
  PaperAiMessage,
} from '../../shared/types';
import { parseFoxPageHref, transformNotePageLinks } from '../lib/notePageLinks';
import { extractPdfFullTextWithPages } from '../lib/pdf';

const ANALYSIS_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  shortDesc: string;
  prompt: string;
}> = [
  {
    id: 'summary',
    label: '全文速读总结',
    shortDesc: '问题、方法、贡献与结论',
    prompt:
      '请对这篇论文做结构化全文速读分析，包含：1) 研究问题与核心动机；2) 本文提出的核心方法与主要创新贡献（3~4条）；3) 关键实验设置与主要结论；4) 一句话总结。请尽量用 [P.x] 标注依据页码。',
  },
  {
    id: 'method',
    label: '方法与公式拆解',
    shortDesc: '架构流程与目标函数',
    prompt:
      '请深入拆解这篇论文的方法设计：1) 问题形式化定义与核心符号表；2) 整体流程/模块架构是如何协同工作的；3) 关键数学公式与损失函数/推理算法推导；4) 与已有代表性做法的本质差异。关键处请标注 [P.x]。',
  },
  {
    id: 'experiments',
    label: '实验与消融审视',
    shortDesc: '基线、提升与可信度',
    prompt:
      '请系统梳理这篇论文的实验验证部分：1) 使用的数据集、评价指标与对比基线；2) 主实验的核心量化结论（给出关键对比幅度）；3) 消融实验分别验证了哪些假设；4) 实验设计是否存在对比不公平或未充分验证之处。请用 [P.x] 标注依据页码。',
  },
  {
    id: 'review',
    label: '审稿优缺点评估',
    shortDesc: 'Strengths / Weaknesses',
    prompt:
      '请以顶会审稿人视角对这篇论文进行客观评审：1) 3 条最突出的优势 (Strengths)；2) 3 条潜在局限性、假设边界或风险 (Weaknesses)；3) 3 个在组会汇报或 rebuttal 中最值得追问的技术问题。请基于原文事实并在要点后标注 [P.x]。',
  },
];

const WEB_AI_TARGETS: ReadonlyArray<{
  label: string;
  url: string;
}> = [
  { label: 'DeepSeek', url: 'https://chat.deepseek.com/' },
  { label: 'Kimi', url: 'https://kimi.moonshot.cn/' },
  { label: '豆包', url: 'https://www.doubao.com/chat/' },
  { label: 'ChatGPT', url: 'https://chatgpt.com/' },
];

function buildClipboardAnalysisPrompt(
  paper: Paper,
  paperContext: string,
  presetPrompt: string,
): string {
  const pageRule =
    paper.fileType !== 'md'
      ? '引用依据时请用精确的单页标记 [P.x]（例如 [P.2] [P.5]）注明页码，以便我贴回 FoxReader 笔记后直接点击跳转。'
      : '请结合对应小节上下文准确分析。';
  return [
    '你是一位严谨的科研论文精读助手，请使用简体中文回答（专业术语、模型名、数据集名与缩写保留英文），并结合下方提供的论文内容完成分析。',
    '排版约定：行内公式用 `$...$`（勿在行内使用 `\\tag{}`）；独立或带编号的公式请换行写成独占三行的 `$$\\n...\\n$$`，勿使用 `\\[...\\]`、`\\(...\\)` 或单行 `$$...$$`。',
    pageRule,
    '',
    `【分析任务】\n${presetPrompt}`,
    '',
    `=== 论文原文与元数据 ===\n${paperContext}`,
  ].join('\n');
}

interface ActiveStreamState {
  requestId: string;
  paperId: string;
  userPrompt: string;
  promptPreset: string;
  content: string;
  reasoning: string;
}

interface ContextMetaInfo {
  paperId: string;
  extractedPages: number;
  totalPages: number;
  truncated: boolean;
  isMarkdown: boolean;
}

function formatPaperMetadataHeader(paper: Paper): string {
  const lines = [`标题：${paper.title}`];
  if (paper.authors) lines.push(`作者：${paper.authors}`);
  if (paper.affiliations) lines.push(`机构：${paper.affiliations}`);
  if (paper.year) lines.push(`年份：${paper.year}`);
  if (paper.venue) lines.push(`发表载体：${paper.venue}`);
  if (paper.doi) lines.push(`DOI：${paper.doi}`);
  if (paper.arxivId) lines.push(`arXiv：${paper.arxivId}`);
  return lines.join('\n');
}

function AiMarkdownView({
  content,
  isPdf,
  onJumpToPage,
}: {
  content: string;
  isPdf: boolean;
  onJumpToPage: (pageNumber: number) => void;
}) {
  const transformed = useMemo(() => {
    const normalized = normalizeRichMarkdown(content, { unwrapOuterMarkdownFence: true });
    return isPdf ? transformNotePageLinks(normalized) : normalized;
  }, [content, isPdf]);

  return (
    <div className="fox-markdown select-text">
      <ReactMarkdown
        remarkPlugins={MARKDOWN_REMARK_PLUGINS}
        rehypePlugins={MARKDOWN_REHYPE_PLUGINS}
        components={{
          table: ({ children, ...rest }) => (
            <div className="fox-table-scroll">
              <table {...rest}>{children}</table>
            </div>
          ),
          a: ({ href, children, ...rest }) => {
            const pageNum = parseFoxPageHref(href);
            if (pageNum !== null && isPdf) {
              return (
                <button
                  type="button"
                  onClick={() => onJumpToPage(pageNum)}
                  title={`跳转到 PDF 第 ${pageNum} 页`}
                  className="inline-flex items-center px-1.5 py-0.2 mx-0.5 rounded bg-violet-100 text-violet-800 hover:bg-violet-200 font-medium text-[11px] tabular-nums align-baseline transition cursor-pointer"
                >
                  {children}
                </button>
              );
            }
            return (
              <a href={href} {...rest}>
                {children}
              </a>
            );
          },
        }}
      >
        {transformed}
      </ReactMarkdown>
    </div>
  );
}

function ReasoningFoldout({
  reasoning,
  defaultOpen = false,
}: {
  reasoning: string;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!reasoning.trim()) return null;

  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/90 text-[11px] text-slate-600 mb-2 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-2.5 py-1.5 flex items-center gap-1.5 text-left font-medium text-slate-500 hover:text-slate-800 transition"
      >
        {open ? <ChevronDown className="w-3 h-3 shrink-0" /> : <ChevronRight className="w-3 h-3 shrink-0" />}
        <span>思考过程</span>
      </button>
      {open && (
        <div className="px-2.5 pb-2 pt-0.5 border-t border-slate-200/60 whitespace-pre-wrap leading-relaxed font-mono text-[10.5px] text-slate-600 max-h-48 overflow-y-auto select-text">
          {reasoning}
        </div>
      )}
    </div>
  );
}

export function AiAnalysisPanel({
  paper,
  llmSettings,
  onSetActiveLlmProfile,
  onOpenLlmSettings,
  onJumpToPage,
  onAppendToNote,
  onCopyText,
  onSuccessToast,
  onErrorToast,
}: {
  paper: Paper;
  llmSettings: LlmSettingsState;
  onSetActiveLlmProfile: (profileId: string) => Promise<void>;
  onOpenLlmSettings: () => void;
  onJumpToPage: (pageNumber: number) => void;
  onAppendToNote: (paperId: string, markdownToAppend: string) => Promise<void>;
  onCopyText: (text: string) => void;
  onSuccessToast?: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}) {
  const [messages, setMessages] = useState<PaperAiMessage[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [showNoProfileWebGuide, setShowNoProfileWebGuide] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [copyingWebPrompt, setCopyingWebPrompt] = useState(false);
  const [webPresetId, setWebPresetId] = useState<string>(ANALYSIS_PRESETS[0].id);
  const [contextMeta, setContextMeta] = useState<ContextMetaInfo | null>(null);
  const [promptInput, setPromptInput] = useState('');
  const [activeStream, setActiveStream] = useState<ActiveStreamState | null>(null);
  const [streamError, setStreamError] = useState<string | null>(null);

  const paperIdRef = useRef(paper.id);
  paperIdRef.current = paper.id;

  const activeStreamRef = useRef<ActiveStreamState | null>(null);
  activeStreamRef.current = activeStream;

  const extractedContextCacheRef = useRef<Map<string, { text: string; meta: ContextMetaInfo }>>(
    new Map(),
  );
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const isPdf = paper.fileType !== 'md';
  const hasProfiles = llmSettings.profiles.length > 0;
  const activeProfile =
    llmSettings.profiles.find((p) => p.id === llmSettings.activeProfileId) ??
    llmSettings.profiles[0] ??
    null;

  useEffect(() => {
    let cancelled = false;
    setLoadingHistory(true);
    setStreamError(null);
    setShowNoProfileWebGuide(false);
    const cachedCtx = extractedContextCacheRef.current.get(paper.id);
    setContextMeta(cachedCtx ? cachedCtx.meta : null);

    void window.foxreader
      .listPaperAiMessages(paper.id)
      .then((rows) => {
        if (!cancelled) {
          setMessages(rows);
        }
      })
      .catch(() => {
        if (!cancelled) setMessages([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false);
      });

    return () => {
      cancelled = true;
    };
  }, [paper.id]);

  useEffect(() => {
    const unsubscribe = window.foxreader.onLlmStreamEvent((event: LlmStreamEvent) => {
      const current = activeStreamRef.current;

      if (event.type === 'delta') {
        if (!current || current.requestId !== event.requestId) return;
        setActiveStream((prev) =>
          prev && prev.requestId === event.requestId
            ? {
                ...prev,
                content: prev.content + (event.contentDelta ?? ''),
                reasoning: prev.reasoning + (event.reasoningDelta ?? ''),
              }
            : prev,
        );
        return;
      }

      if (event.type === 'done' || event.type === 'aborted') {
        if (current?.requestId === event.requestId) {
          setActiveStream(null);
        }
        if (event.paperId === paperIdRef.current) {
          setMessages((prev) => {
            const next = [...prev];
            if (event.userMessage && !next.some((m) => m.id === event.userMessage!.id)) {
              next.push(event.userMessage);
            }
            if (event.assistantMessage && !next.some((m) => m.id === event.assistantMessage!.id)) {
              next.push(event.assistantMessage);
            }
            return next;
          });
        }
        return;
      }

      if (event.type === 'error') {
        if (current?.requestId === event.requestId) {
          setActiveStream(null);
        }
        if (event.paperId === paperIdRef.current) {
          if (event.userMessage) {
            setMessages((prev) =>
              prev.some((m) => m.id === event.userMessage!.id)
                ? prev
                : [...prev, event.userMessage!],
            );
          }
          setStreamError(event.error);
        }
      }
    });

    return unsubscribe;
  }, []);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, activeStream?.content, activeStream?.reasoning]);

  const loadPaperContext = useCallback(async (targetPaper: Paper) => {
    const cached = extractedContextCacheRef.current.get(targetPaper.id);
    if (cached) {
      setContextMeta(cached.meta);
      return cached.text;
    }

    const header = formatPaperMetadataHeader(targetPaper);
    if (targetPaper.fileType === 'md') {
      const mdRaw = await window.foxreader.readMarkdownContent(targetPaper.sha256);
      const truncated = mdRaw.length > 90_000;
      const body = truncated
        ? `${mdRaw.slice(0, 90_000)}\n...[Markdown 文档已达上下文上限并截断]`
        : mdRaw;
      const fullContext = `${header}\n\n${body}`;
      const meta: ContextMetaInfo = {
        paperId: targetPaper.id,
        extractedPages: 1,
        totalPages: 1,
        truncated,
        isMarkdown: true,
      };
      extractedContextCacheRef.current.set(targetPaper.id, { text: fullContext, meta });
      setContextMeta(meta);
      return fullContext;
    }

    const extracted = await extractPdfFullTextWithPages(targetPaper.sha256, 90_000);
    const body = extracted.text.trim()
      ? extracted.text
      : '（未能从该 PDF 中提取出可复制文本，可能为纯扫描图片版 PDF；请仅基于已知元数据回答，勿编造正文细节。）';
    const fullContext = `${header}\n\n${body}`;
    const meta: ContextMetaInfo = {
      paperId: targetPaper.id,
      extractedPages: extracted.extractedPages,
      totalPages: extracted.totalPages,
      truncated: extracted.truncated,
      isMarkdown: false,
    };
    extractedContextCacheRef.current.set(targetPaper.id, { text: fullContext, meta });
    setContextMeta(meta);
    return fullContext;
  }, []);

  const handleSend = useCallback(
    async (rawPrompt: string, presetLabel = '') => {
      const cleanPrompt = rawPrompt.trim();
      if (!cleanPrompt) return;
      if (!activeProfile) {
        onOpenLlmSettings();
        return;
      }
      if (activeStreamRef.current || extracting) return;

      const targetPaper = paper;
      setStreamError(null);
      setExtracting(true);

      let paperContext = '';
      try {
        paperContext = await loadPaperContext(targetPaper);
      } catch (err) {
        setExtracting(false);
        const msg = err instanceof Error ? err.message : String(err);
        setStreamError(`读取论文文本失败：${msg}`);
        return;
      } finally {
        setExtracting(false);
      }

      if (paperIdRef.current !== targetPaper.id) return;

      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const history = messages.slice(-10).map((m) => ({
        role: m.role,
        content: m.contentMd,
      }));

      setActiveStream({
        requestId,
        paperId: targetPaper.id,
        userPrompt: cleanPrompt,
        promptPreset: presetLabel,
        content: '',
        reasoning: '',
      });
      if (!presetLabel) {
        setPromptInput('');
      }

      const startRes = await window.foxreader.startPaperAiStream({
        requestId,
        paperId: targetPaper.id,
        profileId: activeProfile.id,
        promptPreset: presetLabel,
        userPrompt: cleanPrompt,
        paperContext,
        history,
      });

      if (!startRes.ok) {
        setActiveStream(null);
        setStreamError(startRes.error || '启动 AI 分析请求失败。');
      }
    },
    [activeProfile, extracting, loadPaperContext, messages, onOpenLlmSettings, paper],
  );

  const handleStopStream = () => {
    if (!activeStream) return;
    void window.foxreader.cancelPaperAiStream(activeStream.requestId);
  };

  const handleDeleteMessage = async (msgId: string) => {
    await window.foxreader.deletePaperAiMessage(msgId);
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  };

  const handleClearMessages = async () => {
    if (activeStream) {
      await window.foxreader.cancelPaperAiStream(activeStream.requestId);
      setActiveStream(null);
    }
    await window.foxreader.clearPaperAiMessages(paper.id);
    setMessages([]);
    setStreamError(null);
  };

  const handleAppendMessageToNote = async (msg: PaperAiMessage) => {
    try {
      const heading = msg.promptPreset ? `## AI ${msg.promptPreset}` : '## AI 论文分析记录';
      const cleaned = unwrapOuterMarkdownFence(msg.contentMd).trim();
      const payload = `${heading}\n\n${cleaned}`;
      await onAppendToNote(paper.id, payload);
    } catch (err) {
      onErrorToast(err instanceof Error ? err.message : '写入整篇笔记失败');
    }
  };

  const handleCopyForWebAi = async (presetId: string, webAiUrl?: string, webAiName?: string) => {
    if (copyingWebPrompt || extracting) return;
    const preset = ANALYSIS_PRESETS.find((p) => p.id === presetId) ?? ANALYSIS_PRESETS[0];
    setCopyingWebPrompt(true);
    setStreamError(null);
    try {
      const paperContext = await loadPaperContext(paper);
      const fullPrompt = buildClipboardAnalysisPrompt(paper, paperContext, preset.prompt);
      await navigator.clipboard.writeText(fullPrompt);
      if (webAiUrl) {
        await window.foxreader.openExternalUrl(webAiUrl);
        onSuccessToast?.(
          `已复制「${preset.label} + 论文全文」并打开 ${webAiName || '网页版 AI'}，直接按 Ctrl+V 粘贴即可`,
        );
      } else {
        onSuccessToast?.(
          `已复制「${preset.label} + 论文全文」（约 ${(fullPrompt.length / 10000).toFixed(1)} 万字），切到网页版 AI 按 Ctrl+V 粘贴即可`,
        );
      }
    } catch (err) {
      onErrorToast(err instanceof Error ? err.message : '复制论文内容失败');
    } finally {
      setCopyingWebPrompt(false);
    }
  };

  const streamingDisplay = useMemo(() => {
    if (!activeStream || activeStream.paperId !== paper.id) return null;
    return extractThinkBlocks(activeStream.content, activeStream.reasoning);
  }, [activeStream, paper.id]);

  const isBusyThisPaper =
    extracting || (activeStream !== null && activeStream.paperId === paper.id);

  const renderWebAiCard = () => (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
      <div className="flex items-center gap-2">
        <ClipboardCopy className="w-4 h-4 text-slate-600 shrink-0" />
        <div>
          <div className="text-xs font-semibold text-slate-800">方式二：免配置 · 配合免费网页版 AI</div>
          <div className="text-[10.5px] text-slate-500">无需 API Key，一键复制正文去网页提问</div>
        </div>
      </div>
      <div className="space-y-1.5">
        <label className="block text-[10.5px] text-slate-500">选择要带入的精读模板：</label>
        <select
          value={webPresetId}
          onChange={(e) => setWebPresetId(e.target.value)}
          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:border-violet-500"
        >
          {ANALYSIS_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}（{p.shortDesc}）
            </option>
          ))}
        </select>
      </div>
      <button
        type="button"
        disabled={copyingWebPrompt}
        onClick={() => void handleCopyForWebAi(webPresetId)}
        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:border-violet-300 hover:text-violet-700 disabled:opacity-55 transition"
      >
        {copyingWebPrompt ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <ClipboardCopy className="w-3.5 h-3.5" />
        )}
        {copyingWebPrompt ? '正在提取正文并复制...' : '一键复制「模板 + 论文全文」'}
      </button>
      <div className="space-y-1 pt-0.5">
        <div className="text-[10px] text-slate-400">或点击下方按钮自动复制并直达网页（粘贴 Ctrl+V 即可）：</div>
        <div className="grid grid-cols-2 gap-1.5">
          {WEB_AI_TARGETS.map((target) => (
            <button
              key={target.label}
              type="button"
              disabled={copyingWebPrompt}
              onClick={() => void handleCopyForWebAi(webPresetId, target.url, target.label)}
              className="inline-flex items-center justify-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:border-violet-300 hover:text-violet-700 disabled:opacity-50 transition"
            >
              <span>{target.label}</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const renderMessageList = () => (
    <div className="space-y-2.5">
      {messages.map((msg) =>
        msg.role === 'user' ? (
          <div key={msg.id} className="flex justify-end">
            <div className="max-w-[90%] rounded-xl rounded-tr-sm bg-violet-600 text-white px-3 py-2 text-xs leading-relaxed shadow-xs">
              {msg.promptPreset && (
                <div className="text-[10px] font-semibold text-violet-200 mb-0.5">
                  模板：{msg.promptPreset}
                </div>
              )}
              <div className="whitespace-pre-wrap select-text">{msg.contentMd}</div>
            </div>
          </div>
        ) : (
          <div
            key={msg.id}
            className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
              <span className="font-mono truncate">{msg.modelLabel || 'AI 助手'}</span>
              {msg.promptPreset && (
                <span className="rounded bg-violet-50 text-violet-700 px-1.5 py-0.2 font-medium shrink-0">
                  {msg.promptPreset}
                </span>
              )}
            </div>

            <ReasoningFoldout reasoning={msg.reasoningMd} />

            <AiMarkdownView
              content={msg.contentMd}
              isPdf={isPdf}
              onJumpToPage={onJumpToPage}
            />

            <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-1.5">
              <button
                type="button"
                onClick={() => void handleAppendMessageToNote(msg)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-violet-200 bg-violet-50 text-[10.5px] font-medium text-violet-700 hover:bg-violet-100 transition"
              >
                <FilePlus2 className="w-3 h-3" />
                追加到笔记
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onCopyText(unwrapOuterMarkdownFence(msg.contentMd))}
                  title="复制 Markdown 内容"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 text-[10.5px] text-slate-600 hover:border-violet-300 hover:text-violet-700 transition"
                >
                  <Copy className="w-3 h-3" />
                  复制
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteMessage(msg.id)}
                  title="删除此条回复"
                  className="p-1 rounded text-slate-400 hover:text-rose-600 transition"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          </div>
        ),
      )}

      {activeStream && activeStream.paperId === paper.id && (
        <>
          <div className="flex justify-end">
            <div className="max-w-[90%] rounded-xl rounded-tr-sm bg-violet-600 text-white px-3 py-2 text-xs leading-relaxed shadow-xs">
              {activeStream.promptPreset && (
                <div className="text-[10px] font-semibold text-violet-200 mb-0.5">
                  模板：{activeStream.promptPreset}
                </div>
              )}
              <div className="whitespace-pre-wrap">{activeStream.userPrompt}</div>
            </div>
          </div>

          <div className="rounded-xl border border-violet-200 bg-violet-50/20 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-violet-700">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{activeProfile?.model || 'AI'} 正在生成...</span>
            </div>
            {streamingDisplay && (
              <>
                <ReasoningFoldout reasoning={streamingDisplay.reasoningMd} defaultOpen />
                {streamingDisplay.contentMd && (
                  <AiMarkdownView
                    content={streamingDisplay.contentMd}
                    isPdf={isPdf}
                    onJumpToPage={onJumpToPage}
                  />
                )}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="flex flex-col h-full bg-white">
      {/* Top API Source Switcher */}
      <div className="px-3 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center gap-1.5 shrink-0">
        {hasProfiles ? (
          <select
            value={activeProfile?.id ?? ''}
            disabled={isBusyThisPaper}
            onChange={(e) => void onSetActiveLlmProfile(e.target.value)}
            title="切换当前使用的 API 源与模型"
            className="flex-1 min-w-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-violet-500/25 focus:border-violet-500 disabled:opacity-60 truncate"
          >
            {llmSettings.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} · {p.model}
              </option>
            ))}
          </select>
        ) : (
          <div className="flex-1 text-[11px] text-amber-700 font-medium truncate">未配置大模型 API 源</div>
        )}

        <button
          type="button"
          onClick={onOpenLlmSettings}
          title="配置或测试自定义 API 源"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-violet-300 hover:text-violet-700 shrink-0 transition"
        >
          <Settings className="w-3 h-3" />
          配置源
        </button>

        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => void handleClearMessages()}
            title="清空当前论文的 AI 分析记录"
            className="p-1 rounded-md border border-slate-200 bg-white text-slate-400 hover:text-rose-600 hover:border-rose-200 shrink-0 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Main Message Area */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-3">
        {loadingHistory && messages.length === 0 ? (
          <div className="py-6 flex items-center justify-center gap-1.5 text-xs text-slate-400">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            正在加载分析记录...
          </div>
        ) : !hasProfiles ? (
          messages.length === 0 ? (
            <div className="space-y-3 mt-1">
              <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Bot className="w-5 h-5 text-violet-600 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-800">方式一：内置 API 流式分析（推荐）</div>
                    <div className="text-[10.5px] text-slate-500">支持免费官方 API 与本机 Ollama</div>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  设置页已内置 <strong className="text-emerald-700">智谱 GLM-4-Flash（免费）</strong>、<strong className="text-emerald-700">硅基流动（免费模型）</strong> 与 <strong className="text-emerald-700">Ollama 本地</strong> 预设，粘贴一串 Key 即可直接在栏内流式分析、点 `[P.x]` 跳页并一键存入笔记。
                </p>
                <button
                  type="button"
                  onClick={onOpenLlmSettings}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 text-xs font-medium text-white hover:bg-violet-700 transition"
                >
                  <Settings className="w-3.5 h-3.5" />
                  去配置 API 源（含免费预设引导）
                </button>
              </div>

              {renderWebAiCard()}
            </div>
          ) : (
            <>
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2.5 space-y-2">
                <div className="text-[11px] text-amber-900 leading-relaxed">
                  已加载 <strong className="tabular-nums">{messages.length}</strong> 条同步历史记录（本机尚未配置 API 源，仅密钥不同步；可正常浏览、跳页或存笔记，继续提问需先在本机配置源）。
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onOpenLlmSettings}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-violet-600 text-[11px] font-medium text-white hover:bg-violet-700 transition"
                  >
                    <Settings className="w-3 h-3" />
                    去配置 API 源
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNoProfileWebGuide((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-600 hover:border-violet-300 hover:text-violet-700 transition"
                  >
                    <ClipboardCopy className="w-3 h-3" />
                    {showNoProfileWebGuide ? '收起网页 AI' : '网页 AI 方式'}
                  </button>
                </div>
              </div>

              {showNoProfileWebGuide && renderWebAiCard()}

              {renderMessageList()}
            </>
          )
        ) : (
          <>
            {/* Quick 1-click Analysis Templates */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-1 text-[10.5px] text-slate-400">
                <span className="inline-flex items-center gap-1 font-medium text-slate-500">
                  <Sparkles className="w-3 h-3 text-violet-500" />
                  一键精读模板
                </span>
                <div className="flex items-center gap-2">
                  {contextMeta && contextMeta.paperId === paper.id && (
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {contextMeta.isMarkdown
                        ? contextMeta.truncated
                          ? 'Markdown 已截取'
                          : 'Markdown 全文'
                        : contextMeta.truncated
                          ? `${contextMeta.extractedPages}/${contextMeta.totalPages}页`
                          : `${contextMeta.totalPages}页全文`}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={copyingWebPrompt}
                    onClick={() => void handleCopyForWebAi('summary')}
                    title="复制精读 Prompt 与论文全文到剪贴板，贴给网页版 AI 使用"
                    className="inline-flex items-center gap-0.5 text-[10.5px] text-slate-500 hover:text-violet-700 disabled:opacity-50 transition"
                  >
                    <ClipboardCopy className="w-3 h-3" />
                    复制去网页AI
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {ANALYSIS_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isBusyThisPaper}
                    onClick={() => void handleSend(preset.prompt, preset.label)}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-left hover:border-violet-300 hover:bg-violet-50/60 disabled:opacity-50 transition group"
                  >
                    <div className="text-[11px] font-semibold text-slate-700 group-hover:text-violet-800 truncate">
                      {preset.label}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate mt-0.5">{preset.shortDesc}</div>
                  </button>
                ))}
              </div>
            </div>

            {renderMessageList()}

            {extracting && (
              <div className="rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 flex items-center gap-2 text-xs text-violet-800">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>正在提取论文全文与页码索引...</span>
              </div>
            )}

            {streamError && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 space-y-1">
                <div className="font-medium">分析请求失败</div>
                <div className="text-[11px] leading-relaxed break-words">{streamError}</div>
              </div>
            )}
          </>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Bottom Follow-up Composer */}
      <div className="p-2.5 border-t border-slate-200 bg-slate-50/70 shrink-0">
        <div className="rounded-xl border border-slate-200 bg-white p-2 focus-within:border-violet-500 focus-within:ring-2 focus-within:ring-violet-500/20 transition">
          <textarea
            rows={2}
            value={promptInput}
            disabled={!hasProfiles || extracting}
            onChange={(e) => setPromptInput(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229
              ) {
                e.preventDefault();
                void handleSend(promptInput);
              }
            }}
            placeholder={
              hasProfiles
                ? '基于论文原文自由追问（Enter 发送，Shift+Enter 换行）...'
                : '请先点击上方「配置源」添加模型 API...'
            }
            className="w-full resize-none bg-transparent text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none leading-relaxed select-text"
          />
          <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 mt-1">
            <span className="text-[10px] text-slate-400">
              {isPdf ? '支持自动带入 [P.x] 页码跳转' : '基于当前 Markdown 全文对话'}
            </span>
            {activeStream && activeStream.paperId === paper.id ? (
              <button
                type="button"
                onClick={handleStopStream}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-medium hover:bg-rose-700 transition"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                停止生成
              </button>
            ) : (
              <button
                type="button"
                disabled={!hasProfiles || extracting || !promptInput.trim()}
                onClick={() => void handleSend(promptInput)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-600 text-white text-[11px] font-medium hover:bg-violet-700 disabled:opacity-45 transition"
              >
                <Send className="w-3 h-3" />
                发送
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
