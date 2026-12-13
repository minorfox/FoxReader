import {
  buildChatCompletionsUrl,
  buildModelsUrl,
  extractExecutableFromWindowsCommand,
  extractThinkBlocks,
  normalizeAllowedExternalUrl,
} from '../shared/llmUrl.js';
import type { LlmChatTurn, LlmListModelsResult, LlmTestResult } from '../shared/types.js';

export {
  buildChatCompletionsUrl,
  buildModelsUrl,
  extractExecutableFromWindowsCommand,
  extractThinkBlocks,
  normalizeAllowedExternalUrl,
};
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function buildPaperSystemPrompt(isPdf: boolean): string {
  const pageRule = isPdf
    ? '4. 凡引用论文中的核心论点、方法细节、公式或实验数值，必须在对应句末用精确的单页标记 `[P.x]`（例如 `[P.2]`、`[P.6]`）注明来源页码，方便用户点击跳转。不要把多页合并写成 `[P.2-4]` 或 `[P.2,3]`，而应逐页写成 `[P.2] [P.3]`。'
    : '4. 结合当前 Markdown 文献内容准确作答，清晰指出论据所在的小节标题或上下文位置。';

  return [
    '你是 FoxReader 内置的科研论文精读助手，默认使用简体中文回答（专业术语、模型名、数据集名、指标名及缩写保留英文原文）。',
    '请严格遵守以下准则：',
    '1. 所有事实、公式推导与实验数字必须严格依据下方提供的论文内容，不得编造原文未出现的实验结果、页码或文献引用；如原文截断或未提及，请直接说明。',
    '2. 数学公式请严格使用 Markdown-KaTeX 规范：行内公式用 `$...$`（不要在行内公式中使用 `\\tag{}`）；独立展示或带编号的公式必须另起段落，将开闭符号各占一行写成 `$$\\n...\\n$$`（绝对不要把 `$$...$$` 写在同一行，也不要使用 `\\[...\\]`、`\\(...\\)` 或未包裹 `$$` 的裸环境）。结构化对比优先使用 Markdown 列表或表格。',
    '3. 回答应直击重点、逻辑清晰、学术严谨，避免空洞套话。',
    pageRule,
  ].join('\n');
}

function buildAuthHeaders(apiKey: string, accept: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: accept,
  };
  const trimmedKey = apiKey.trim();
  if (trimmedKey) {
    headers.Authorization = `Bearer ${trimmedKey}`;
  }
  return headers;
}

async function formatHttpError(res: Response): Promise<string> {
  let detail = '';
  try {
    const text = (await res.text()).trim();
    if (text) {
      try {
        const parsed = JSON.parse(text) as {
          error?: { message?: unknown } | unknown;
          message?: unknown;
          detail?: unknown;
        };
        if (typeof parsed?.error === 'object' && parsed.error && 'message' in parsed.error) {
          detail = String((parsed.error as { message: unknown }).message);
        } else if (typeof parsed?.error === 'string') {
          detail = parsed.error;
        } else if (typeof parsed?.message === 'string') {
          detail = parsed.message;
        } else if (typeof parsed?.detail === 'string') {
          detail = parsed.detail;
        } else {
          detail = text.slice(0, 260);
        }
      } catch {
        detail = text.slice(0, 260);
      }
    }
  } catch {
    // Ignore error body read failure
  }
  return detail
    ? `API 请求失败 (HTTP ${res.status}): ${detail}`
    : `API 请求失败 (HTTP ${res.status})`;
}

function extractTextFromDeltaField(val: unknown): string {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) {
    let acc = '';
    for (const part of val) {
      if (typeof part === 'string') {
        acc += part;
      } else if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
        acc += (part as { text: string }).text;
      }
    }
    return acc;
  }
  return '';
}

export interface StreamOpenAiOptions {
  fetchImpl?: FetchLike;
  baseUrl: string;
  apiKey: string;
  model: string;
  messages: LlmChatTurn[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  stallTimeoutMs?: number;
  onDelta?: (delta: { contentDelta?: string; reasoningDelta?: string }) => void;
}

export async function streamOpenAiChatCompletion(
  options: StreamOpenAiOptions,
): Promise<{ content: string; reasoning: string; model: string }> {
  const fetchFn: FetchLike = options.fetchImpl ?? fetch;
  const endpoint = buildChatCompletionsUrl(options.baseUrl);
  const stallTimeoutMs = options.stallTimeoutMs ?? 60_000;

  const internalController = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    internalController.abort(options.signal?.reason);
  };
  if (options.signal) {
    if (options.signal.aborted) {
      internalController.abort(options.signal.reason);
    } else {
      options.signal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  const armStallTimer = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      timedOut = true;
      internalController.abort(new Error('模型响应超时，请检查网络连接或 API 源配置。'));
    }, stallTimeoutMs);
  };

  armStallTimer();
  try {
    const bodyPayload: Record<string, unknown> = {
      model: options.model.trim(),
      messages: options.messages,
      stream: true,
      temperature: options.temperature ?? 0.3,
    };
    if (typeof options.maxTokens === 'number' && options.maxTokens > 0) {
      bodyPayload.max_tokens = options.maxTokens;
    }

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: buildAuthHeaders(options.apiKey, 'text/event-stream, application/json'),
      body: JSON.stringify(bodyPayload),
      signal: internalController.signal,
    });

    if (!res.ok) {
      throw new Error(await formatHttpError(res));
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType.includes('application/json') || !res.body) {
      const json = (await res.json()) as {
        model?: string;
        choices?: Array<{
          message?: {
            content?: unknown;
            reasoning_content?: unknown;
            reasoning?: unknown;
          };
        }>;
      };
      const choice = json?.choices?.[0]?.message;
      const content = extractTextFromDeltaField(choice?.content);
      const reasoning =
        extractTextFromDeltaField(choice?.reasoning_content) ||
        extractTextFromDeltaField(choice?.reasoning);
      if (content || reasoning) {
        options.onDelta?.({
          ...(content ? { contentDelta: content } : {}),
          ...(reasoning ? { reasoningDelta: reasoning } : {}),
        });
      }
      return {
        content,
        reasoning,
        model: json?.model || options.model,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuffer = '';
    let content = '';
    let reasoning = '';
    let resolvedModel = options.model;

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      if (!line || line.startsWith(':')) return false;
      if (!line.startsWith('data:')) return false;
      const payloadStr = line.slice('data:'.length).trim();
      if (!payloadStr) return false;
      if (payloadStr === '[DONE]') return true;

      try {
        const parsed = JSON.parse(payloadStr) as {
          model?: string;
          error?: { message?: unknown };
          choices?: Array<{
            delta?: {
              content?: unknown;
              reasoning_content?: unknown;
              reasoning?: unknown;
              thinking?: unknown;
            };
            message?: {
              content?: unknown;
              reasoning_content?: unknown;
            };
          }>;
        };
        if (parsed.error?.message) {
          throw new Error(String(parsed.error.message));
        }
        if (typeof parsed.model === 'string' && parsed.model.trim()) {
          resolvedModel = parsed.model.trim();
        }
        const firstChoice = parsed.choices?.[0];
        const delta = firstChoice?.delta ?? firstChoice?.message;
        if (!delta) return false;

        const cDelta = extractTextFromDeltaField(delta.content);
        const rDelta =
          extractTextFromDeltaField((delta as { reasoning_content?: unknown }).reasoning_content) ||
          extractTextFromDeltaField((delta as { reasoning?: unknown }).reasoning) ||
          extractTextFromDeltaField((delta as { thinking?: unknown }).thinking);

        if (cDelta || rDelta) {
          content += cDelta;
          reasoning += rDelta;
          options.onDelta?.({
            ...(cDelta ? { contentDelta: cDelta } : {}),
            ...(rDelta ? { reasoningDelta: rDelta } : {}),
          });
        }
      } catch (err) {
        if (err instanceof Error && !err.message.includes('JSON')) {
          throw err;
        }
        // Ignore partial or non-JSON SSE keepalive comments
      }
      return false;
    };

    try {
      let doneReading = false;
      while (!doneReading) {
        const { done, value } = await reader.read();
        if (done) break;
        armStallTimer();
        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';
        for (const line of lines) {
          if (processLine(line)) {
            doneReading = true;
            break;
          }
        }
      }
      if (!doneReading) {
        lineBuffer += decoder.decode();
        if (lineBuffer.trim()) {
          processLine(lineBuffer);
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }

    return { content, reasoning, model: resolvedModel };
  } catch (err) {
    if (timedOut) {
      throw new Error('模型响应超时，请检查网络连接或 API 源配置。');
    }
    throw err;
  } finally {
    if (stallTimer) clearTimeout(stallTimer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}

export async function testOpenAiConnection(options: {
  fetchImpl?: FetchLike;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}): Promise<LlmTestResult> {
  const fetchFn: FetchLike = options.fetchImpl ?? fetch;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 20_000);

  try {
    const endpoint = buildChatCompletionsUrl(options.baseUrl);
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: buildAuthHeaders(options.apiKey, 'application/json'),
      body: JSON.stringify({
        model: options.model.trim(),
        messages: [{ role: 'user', content: 'Reply with OK.' }],
        max_tokens: 16,
        stream: false,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return {
        ok: false,
        latencyMs: Date.now() - startedAt,
        error: await formatHttpError(res),
      };
    }

    const json = (await res.json()) as {
      model?: string;
      choices?: Array<{
        message?: { content?: unknown; reasoning_content?: unknown };
      }>;
    };
    const msg = json?.choices?.[0]?.message;
    const reply =
      extractTextFromDeltaField(msg?.content).trim() ||
      extractTextFromDeltaField(msg?.reasoning_content).trim() ||
      'OK';

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: json?.model || options.model.trim(),
      replyPreview: reply.slice(0, 80),
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: isAbort
        ? '连接测试超时，请检查 API 地址或代理设置。'
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

const DEPRIORITIZED_MODEL_PREFIX_RE = /^(cmaas-|ft:|tuned-|batch-|eval-)/i;
const NON_CHAT_MODEL_KEYWORD_RE =
  /(embedding|rerank|bge-|gte-|whisper|tts|asr|speech|audio|paraformer|cosyvoice|sambert|sensevoice|wanx|wan2|flux|dall-e|imagen|stable-diffusion|sdxl|kolors|cogvideo|cogview|moderation|realtime|transcribe|ocr)/i;

/**
 * Partition returned model IDs into primary chat/reasoning models first and
 * internal/non-chat models second, sorting each bucket alphabetically.
 */
export function rankOpenAiModels(models: readonly string[]): string[] {
  const unique = Array.from(new Set(models.map((m) => m.trim()).filter(Boolean)));
  const primary: string[] = [];
  const secondary: string[] = [];

  for (const id of unique) {
    if (DEPRIORITIZED_MODEL_PREFIX_RE.test(id) || NON_CHAT_MODEL_KEYWORD_RE.test(id)) {
      secondary.push(id);
    } else {
      primary.push(id);
    }
  }

  primary.sort((a, b) => a.localeCompare(b));
  secondary.sort((a, b) => a.localeCompare(b));
  return [...primary, ...secondary];
}

export async function listOpenAiModels(options: {
  fetchImpl?: FetchLike;
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
}): Promise<LlmListModelsResult> {
  const fetchFn: FetchLike = options.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);

  try {
    const endpoint = buildModelsUrl(options.baseUrl);
    const res = await fetchFn(endpoint, {
      method: 'GET',
      headers: buildAuthHeaders(options.apiKey, 'application/json'),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ok: false, models: [], error: await formatHttpError(res) };
    }

    const json = (await res.json()) as {
      data?: Array<{ id?: unknown }>;
      models?: Array<{ id?: unknown; name?: unknown }>;
    };
    const seen = new Set<string>();
    const models: string[] = [];
    const list = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
    for (const entry of list) {
      const id =
        typeof entry?.id === 'string'
          ? entry.id.trim()
          : typeof (entry as { name?: unknown })?.name === 'string'
            ? (entry as { name: string }).name.trim()
            : '';
      if (id && !seen.has(id)) {
        seen.add(id);
        models.push(id);
      }
    }
    return { ok: true, models: rankOpenAiModels(models) };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      models: [],
      error: isAbort
        ? '拉取模型列表超时。'
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
