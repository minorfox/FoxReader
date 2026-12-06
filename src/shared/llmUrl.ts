const VERSIONED_PATH_RE = /\/v\d+(?:alpha|beta\d*)?$/i;

function parseValidatedBaseUrl(rawBaseUrl: string): { base: string; hashPinned: boolean } {
  const trimmed = rawBaseUrl.trim();
  if (!trimmed) {
    throw new Error('API Base URL 格式无效，需以 http:// 或 https:// 开头');
  }
  const hashPinned = trimmed.endsWith('#');
  const bare = (hashPinned ? trimmed.slice(0, -1) : trimmed).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(bare);
  } catch {
    throw new Error('API Base URL 格式无效，需以 http:// 或 https:// 开头');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('API Base URL 格式无效，需以 http:// 或 https:// 开头');
  }
  return { base: bare, hashPinned };
}

/**
 * Resolves an OpenAI-compatible Chat Completions endpoint from a user-entered Base URL.
 * Supports root domains, /v1, /api/v3, /api/paas/v4, full /chat/completions URLs, and trailing `#` pinning.
 */
export function buildChatCompletionsUrl(rawBaseUrl: string): string {
  const { base, hashPinned } = parseValidatedBaseUrl(rawBaseUrl);
  if (/\/chat\/completions$/i.test(base)) {
    return base;
  }
  if (hashPinned) {
    return `${base}/chat/completions`;
  }
  const parsed = new URL(base);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (VERSIONED_PATH_RE.test(cleanPath)) {
    return `${base}/chat/completions`;
  }
  return `${base}/v1/chat/completions`;
}

/**
 * Resolves an OpenAI-compatible `/models` endpoint matching `buildChatCompletionsUrl`.
 */
export function buildModelsUrl(rawBaseUrl: string): string {
  const chatUrl = buildChatCompletionsUrl(rawBaseUrl);
  return chatUrl.replace(/\/chat\/completions$/i, '/models');
}

/**
 * Extracts `<think>...</think>` blocks emitted inside `content` by reasoning models when
 * explicit `reasoning_content` is not provided separately.
 */
export function extractThinkBlocks(
  content: string,
  explicitReasoning = '',
): { contentMd: string; reasoningMd: string } {
  const cleanExplicit = explicitReasoning.trim();
  if (cleanExplicit.length > 0) {
    return {
      contentMd: content.trim(),
      reasoningMd: cleanExplicit,
    };
  }

  const thinkParts: string[] = [];
  let stripped = content.replace(/<think>([\s\S]*?)<\/think>/gi, (_full, inner: string) => {
    const piece = inner.trim();
    if (piece) thinkParts.push(piece);
    return '';
  });

  const unclosedMatch = /^([\s\S]*?)<think>([\s\S]*)$/i.exec(stripped);
  if (unclosedMatch) {
    const piece = unclosedMatch[2].trim();
    if (piece) thinkParts.push(piece);
    stripped = unclosedMatch[1];
  }

  return {
    contentMd: stripped.trim(),
    reasoningMd: thinkParts.join('\n\n').trim(),
  };
}

/**
 * Validates and normalizes an external web URL so only safe `http:` / `https:` URLs
 * with a non-empty hostname can be opened in the OS browser.
 */
export function normalizeAllowedExternalUrl(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error('外部链接无效：仅支持 http:// 或 https:// 网页地址。');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('外部链接格式无效，无法在浏览器中打开。');
  }
  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || !parsed.hostname) {
    throw new Error('已拦截不安全的外部链接协议（仅允许 http / https）。');
  }
  return parsed.toString();
}

/**
 * Extracts the `.exe` path from a Windows registry `shell\open\command` string and expands `%VAR%` tokens.
 */
export function extractExecutableFromWindowsCommand(
  rawCommand: string,
  env?: Record<string, string | undefined>,
): string | null {
  if (typeof rawCommand !== 'string') return null;
  const trimmed = rawCommand.trim();
  if (!trimmed) return null;

  const quotedMatch = /^"([^"]+\.exe)"/i.exec(trimmed);
  const unquotedMatch = !quotedMatch && !trimmed.startsWith('"') ? /^(\S+\.exe)/i.exec(trimmed) : null;
  const rawExe = (quotedMatch?.[1] ?? unquotedMatch?.[1] ?? '').trim();
  if (!rawExe) return null;

  const lookupEnv =
    env ?? (typeof process !== 'undefined' ? (process.env as Record<string, string | undefined>) : {});
  const envEntries = Object.entries(lookupEnv);

  const expanded = rawExe.replace(/%([^%]+)%/g, (full, varName: string) => {
    const exact = lookupEnv[varName];
    if (typeof exact === 'string' && exact.length > 0) return exact;
    const found = envEntries.find(
      ([k, v]) => k.toLowerCase() === varName.toLowerCase() && typeof v === 'string' && v.length > 0,
    );
    return found?.[1] ?? full;
  });

  const clean = expanded.trim();
  return clean.toLowerCase().endsWith('.exe') ? clean : null;
}
