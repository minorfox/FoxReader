export interface NormalizeRichMarkdownOptions {
  unwrapOuterMarkdownFence?: boolean;
}

const OUTER_FENCE_OPEN_RE = /^([`~]{3,})[ \t]*(?:markdown|md)?[ \t]*$/i;
const FENCE_OPEN_LINE_RE = /^[ \t]{0,3}(?:>[ \t]*)*((`{3,}|~{3,}))(.*)$/;
const HTML_RAW_BLOCK_START_RE = /^[ \t]*<(pre|script|style)(?=[\s>])/i;
const HTML_RAW_BLOCK_END_RE = /<\/(pre|script|style)>/i;

const OPEN_ADJACENT_PUNCT_RE = /^[“‘（【《〈「『([{"']/;
const CLOSE_ADJACENT_PUNCT_RE = /[”’）】》〉」』)\]}"'%°]$/;
const CJK_OR_WORD_RE = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7afA-Za-z0-9]/;

const DISPLAY_ONLY_CMD_RE =
  /(?:\\tag\*?\s*\{|\\(?:notag|nonumber)\b|\\begin\{(?:equation|align|alignat|gather|CD|split|aligned)\*?\}|\\\\)/;
const STANDALONE_TAIL_RE =
  /^[ \t]*(?:(?:\[(?:[Pp]\.?\s*\d+|第\s*\d+\s*页)\](?:\(#fox-page-\d+\))?[ \t]*)+[。，；.,;：:]?[ \t]*|[。.；;]?[ \t]*)$/;
const ORPHAN_PUNCT_RE = /^[。，；.,;]$/;

const MATH_CONTENT_SIGNAL_RE = /(?:\\[a-zA-Z]{2,}|\\[,;:!]|[_^]|\\tag\b|\\begin\{)/;
const BARE_DISPLAY_ENV_RE =
  /^([ \t]*(?:>[ \t]*)*)\\begin\{(equation\*?|align\*?|alignat\*?|gather\*?|CD)\}([\s\S]*?)\\end\{\2\}([ \t]*)$/gm;

function makePlaceholderFactory(existingText: string) {
  let salt = 'FXN';
  while (existingText.includes(`__${salt}_`)) {
    salt += 'X';
  }
  const tokens: string[] = [];
  const mask = (value: string): string => {
    const token = `__${salt}_${tokens.length}__`;
    tokens.push(value);
    return token;
  };
  const restore = (text: string): string => {
    let out = text;
    // Restore in reverse creation order so nested/layered masks unwrap cleanly.
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
      const token = `__${salt}_${i}__`;
      if (out.includes(token)) {
        out = out.split(token).join(tokens[i]);
      }
    }
    return out;
  };
  return { mask, restore };
}

/**
 * Unwrap an outer ```markdown / ```md / ``` wrapper ONLY when it wraps the
 * entire response without closing early in the middle.
 */
export function unwrapOuterMarkdownFence(raw: string): string {
  const normalized = raw.replace(/\r\n?/g, '\n');
  const trimmed = normalized.trim();
  if (!trimmed) return raw;

  const lines = trimmed.split('\n');
  if (lines.length < 2) return raw;

  const openMatch = OUTER_FENCE_OPEN_RE.exec(lines[0]);
  if (!openMatch) return raw;

  const fenceMarker = openMatch[1];
  const fenceChar = fenceMarker[0];
  const fenceLen = fenceMarker.length;

  const closeLineRe = new RegExp(`^[ \\t]*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}[ \\t]*$`);
  if (!closeLineRe.test(lines[lines.length - 1])) {
    return raw;
  }

  for (let i = 1; i < lines.length - 1; i += 1) {
    if (closeLineRe.test(lines[i])) {
      return raw;
    }
  }

  return lines.slice(1, -1).join('\n');
}

interface TextSegment {
  isProtected: boolean;
  text: string;
}

function splitProtectedCodeSegments(text: string): TextSegment[] {
  const lines = text.split('\n');
  const segments: TextSegment[] = [];
  let buf: string[] = [];
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;
  let activeRawTag: string | null = null;

  const flush = (isProtected: boolean) => {
    if (buf.length === 0) return;
    segments.push({ isProtected, text: buf.join('\n') });
    buf = [];
  };

  for (const line of lines) {
    if (activeRawTag) {
      buf.push(line);
      const endMatch = HTML_RAW_BLOCK_END_RE.exec(line);
      if (endMatch && endMatch[1].toLowerCase() === activeRawTag) {
        activeRawTag = null;
        flush(true);
      }
      continue;
    }

    if (activeFenceChar) {
      buf.push(line);
      const strippedQuote = line.replace(/^[ \t]*(?:>[ \t]*)*/, '');
      const closeRe = new RegExp(
        `^[ \\t]{0,3}${activeFenceChar === '`' ? '`' : '~'}{${activeFenceLen},}[ \\t]*$`,
      );
      if (closeRe.test(strippedQuote)) {
        activeFenceChar = null;
        activeFenceLen = 0;
        flush(true);
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_LINE_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as '`' | '~';
      const info = fenceMatch[3] ?? '';
      // Per CommonMark, backtick fence info strings cannot contain backticks (those are inline code).
      if (ch === '~' || !info.includes('`')) {
        flush(false);
        activeFenceChar = ch;
        activeFenceLen = marker.length;
        buf.push(line);
        continue;
      }
    }

    const rawStartMatch = HTML_RAW_BLOCK_START_RE.exec(line);
    if (rawStartMatch) {
      const tag = rawStartMatch[1].toLowerCase();
      flush(false);
      buf.push(line);
      const closeSameLine = new RegExp(`</${tag}>`, 'i').test(line);
      if (closeSameLine) {
        flush(true);
      } else {
        activeRawTag = tag;
      }
      continue;
    }

    buf.push(line);
  }

  flush(Boolean(activeFenceChar || activeRawTag));
  return segments;
}

/**
 * Replace CommonMark inline backtick code spans within each paragraph while leaving
 * unclosed backtick runs untouched.
 */
function maskInlineCodeSpans(text: string, mask: (val: string) => string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let len = 0;
      while (i + len < text.length && text[i + len] === '`') {
        len += 1;
      }
      // Look ahead for exact matching backtick run before a blank-line paragraph break.
      let j = i + len;
      let matchedEnd = -1;
      while (j < text.length) {
        if (text[j] === '\n' && text[j + 1] === '\n') {
          break;
        }
        if (text[j] === '`') {
          let closeLen = 0;
          while (j + closeLen < text.length && text[j + closeLen] === '`') {
            closeLen += 1;
          }
          if (closeLen === len) {
            matchedEnd = j + closeLen;
            break;
          }
          j += closeLen;
          continue;
        }
        j += 1;
      }
      if (matchedEnd !== -1) {
        out += mask(text.slice(i, matchedEnd));
        i = matchedEnd;
        continue;
      }
      out += text.slice(i, i + len);
      i += len;
      continue;
    }
    out += text[i];
    i += 1;
  }
  return out;
}

function getLineContext(src: string, startOffset: number, endOffset: number) {
  const prevNewline = src.lastIndexOf('\n', startOffset - 1);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const nextNewline = src.indexOf('\n', endOffset);
  const lineEnd = nextNewline === -1 ? src.length : nextNewline;
  return {
    lineStart,
    lineEnd,
    beforeOnLine: src.slice(lineStart, startOffset),
    afterOnLine: src.slice(endOffset, lineEnd),
  };
}

function formatDisplayInnerLines(rawInner: string, quoteIndent: string, contIndent: string): string {
  const lines = rawInner.replace(/^\n+|\n+$/g, '').split('\n');
  return lines
    .map((line) => {
      let cleaned = line;
      if (quoteIndent && cleaned.startsWith(quoteIndent)) {
        cleaned = cleaned.slice(quoteIndent.length);
      } else if (quoteIndent.includes('>')) {
        cleaned = cleaned.replace(/^[ \t]*(?:>[ \t]*)+/, '');
      }
      if (!cleaned.trim()) return contIndent.trimEnd();
      return `${contIndent}${cleaned.trimStart()}`;
    })
    .join('\n');
}

function normalizeDisplayBlocks(text: string): string {
  let out = '';
  let cursor = 0;

  const re = /\$\$([\s\S]+?)\$\$/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index < cursor) continue;
    const inner = match[1];
    if (!inner.trim()) continue;

    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    const prevNl = text.lastIndexOf('\n', matchStart - 1);
    const rawLineStart = prevNl === -1 ? 0 : prevNl + 1;
    const nextNl = text.indexOf('\n', matchEnd);
    const lineEnd = nextNl === -1 ? text.length : nextNl;
    const fullQuoteIndent = /^[ \t]*(?:>[ \t]*)*/.exec(text.slice(rawLineStart, matchStart))?.[0] ?? '';

    const unconsumedBefore = text.slice(cursor, matchStart);
    const virtualText = out + unconsumedBefore;
    const lastOutNl = virtualText.lastIndexOf('\n');
    const currentBeforeOnLine = virtualText.slice(lastOutNl === -1 ? 0 : lastOutNl + 1);
    const afterOnLine = text.slice(matchEnd, lineEnd);

    const prefixMatch = /^([ \t]*(?:>[ \t]*)*)((?:(?:[-+*]|\d+[.)])[ \t]+)?)$/.exec(
      currentBeforeOnLine,
    );
    const hasDisplayOnlyCmd = DISPLAY_ONLY_CMD_RE.test(inner);
    const isStandaloneTail = STANDALONE_TAIL_RE.test(afterOnLine);

    const shouldPromote =
      inner.includes('\n') || hasDisplayOnlyCmd || (Boolean(prefixMatch) && isStandaloneTail);

    if (!shouldPromote) {
      out += `${unconsumedBefore}$$${inner.trim()}$$`;
      cursor = matchEnd;
      continue;
    }

    const baseOut = virtualText.slice(0, virtualText.length - currentBeforeOnLine.length);
    let contIndent = fullQuoteIndent;
    let blockBody: string;

    if (prefixMatch) {
      const quoteIndent = prefixMatch[1];
      const listMarker = prefixMatch[2];
      contIndent = listMarker ? `${quoteIndent}${' '.repeat(listMarker.length)}` : quoteIndent;
      const formattedInner = formatDisplayInnerLines(inner, quoteIndent, contIndent);
      blockBody = `${quoteIndent}${listMarker}$$\n${formattedInner}\n${contIndent}$$`;
    } else {
      const quoteIndent = /^[ \t]*(?:>[ \t]*)*/.exec(currentBeforeOnLine)?.[0] || fullQuoteIndent;
      contIndent = quoteIndent;
      const formattedInner = formatDisplayInnerLines(inner, quoteIndent, quoteIndent);
      const lead = currentBeforeOnLine.trimEnd();
      blockBody = `${lead}\n${quoteIndent}$$\n${formattedInner}\n${quoteIndent}$$`;
    }

    if (afterOnLine.includes('$$')) {
      let nextPos = matchEnd;
      while (nextPos < lineEnd && (text[nextPos] === ' ' || text[nextPos] === '\t')) {
        nextPos += 1;
      }
      out = `${baseOut}${blockBody}\n${contIndent}`;
      cursor = nextPos;
      re.lastIndex = nextPos;
    } else {
      const tailTrimmed = afterOnLine.trim();
      const hasMeaningfulTail = tailTrimmed.length > 0 && !ORPHAN_PUNCT_RE.test(tailTrimmed);
      out = hasMeaningfulTail
        ? `${baseOut}${blockBody}\n${contIndent}${tailTrimmed}`
        : `${baseOut}${blockBody}`;
      cursor = lineEnd;
      re.lastIndex = lineEnd;
    }
  }

  return out + text.slice(cursor);
}

function normalizeProseSegment(segment: string, mask: (val: string) => string): string {
  // 0. Mask inline backtick code spans before touching any math or punctuation.
  let out = maskInlineCodeSpans(segment, mask);

  // 1. Replace KaTeX-unsupported display environments (`multline` / `multline*`) with `gather`.
  out = out.replace(
    /\\begin\{(multline\*?)\}([\s\S]*?)\\end\{\1\}/g,
    (_m, envName: string, body: string) => {
      const target = envName.endsWith('*') ? 'gather*' : 'gather';
      return `\\begin{${target}}${body}\\end{${target}}`;
    },
  );

  // 2. Convert LaTeX display \[ ... \] -> $$\n...\n$$ when multiline, standalone non-numeric, or math-like.
  out = out.replace(/\\\[([\s\S]+?)\\\]/g, (full, inner: string, offset: number, src: string) => {
    const trimmed = inner.trim();
    if (!trimmed) return full;
    if (inner.includes('\n')) {
      return `$$\n${inner.replace(/^\n+|\n+$/g, '')}\n$$`;
    }
    const { beforeOnLine, afterOnLine } = getLineContext(src, offset, offset + full.length);
    const isStandaloneLine =
      /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+)?$/.test(beforeOnLine) &&
      STANDALONE_TAIL_RE.test(afterOnLine);
    if ((isStandaloneLine && !/^\d+$/.test(trimmed)) || MATH_CONTENT_SIGNAL_RE.test(trimmed)) {
      return `$$\n${trimmed}\n$$`;
    }
    return full;
  });

  // 3. Mask existing $$...$$ briefly so bare \begin{equation|align|gather} wrapping cannot double-wrap.
  const preWrapTokens: Array<{ token: string; value: string }> = [];
  let wrapSalt = 'FXW';
  while (out.includes(`__${wrapSalt}_`)) wrapSalt += 'W';
  out = out.replace(/\$\$[\s\S]+?\$\$/g, (full) => {
    const token = `__${wrapSalt}_${preWrapTokens.length}__`;
    preWrapTokens.push({ token, value: full });
    return token;
  });

  out = out.replace(
    BARE_DISPLAY_ENV_RE,
    (_full, prefix: string, env: string, body: string) => {
      const innerLines = `\\begin{${env}}${body}\\end{${env}}`
        .split('\n')
        .map((line) => (prefix && line.startsWith(prefix) ? line : `${prefix}${line.trimStart()}`))
        .join('\n');
      return `${prefix}$$\n${innerLines}\n${prefix}$$`;
    },
  );

  for (let i = preWrapTokens.length - 1; i >= 0; i -= 1) {
    out = out.split(preWrapTokens[i].token).join(preWrapTokens[i].value);
  }

  // 3.5 Promote standalone single-dollar `$ ... \tag{...} $` lines to `$$ ... $$`
  // so normalizeDisplayBlocks handles them uniformly (including trailing [P.x] or blockquote indents).
  out = out.replace(
    /(?<!\\|\$)\$(?!\$)([^\n$]+?)(?<!\\)\$(?!\$)/g,
    (full, inner: string, offset: number, src: string) => {
      if (!/\\tag\*?\s*\{/.test(inner)) {
        return full;
      }
      const { beforeOnLine, afterOnLine } = getLineContext(src, offset, offset + full.length);
      const isStandalonePrefix = /^[ \t]*(?:>[ \t]*)*(?:(?:[-+*]|\d+[.)])[ \t]+)?$/.test(
        beforeOnLine,
      );
      if (isStandalonePrefix && STANDALONE_TAIL_RE.test(afterOnLine)) {
        return `$$${inner.trim()}$$`;
      }
      return full;
    },
  );

  // 4. Normalize all $$ ... $$ blocks (single-line \tag{}, attached \begin{aligned}, trailing [P.x]).
  out = normalizeDisplayBlocks(out);

  // 5. Mask finalized $$...$$ display math blocks before inline passes.
  out = out.replace(/\$\$[\s\S]+?\$\$/g, (full) => mask(full));

  // 6. Convert LaTeX inline \( ... \) -> $...$ (skip escaped bracket before `\(`, if any).
  out = out.replace(/(?<!\\)\\\(([^\n]+?)\\\)/g, (full, inner: string) => {
    const compact = inner.trim();
    if (!compact) return full;
    return `$${compact}$`;
  });

  // 7. Mid-sentence single-dollar `$ ... \tag{...} ... $` fallback (rewrite \tag to inline text).
  out = out.replace(
    /(?<!\\|\$)\$(?!\$)([^\n$]+?)(?<!\\)\$(?!\$)/g,
    (full, inner: string) => {
      if (!/\\tag\*?\s*\{/.test(inner)) {
        return full;
      }
      const fixedInline = inner.replace(
        /\\tag\*?\s*\{([^{}]*)\}/g,
        (_m, tagVal: string) => `\\quad (\\text{${tagVal}})`,
      );
      return `$${fixedInline}$`;
    },
  );

  // 8. Mask inline $...$ math and real HTML tags/comments (not bare inequality `<` operators) so CJK bolding never breaks inside formulas or attrs.
  out = out.replace(/(?<!\\|\$)\$(?!\$)([^\n$]+?)(?<!\\)\$(?!\$)/g, (full) => mask(full));
  out = out.replace(
    /<!--[\s\S]*?-->|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\s*\/?>/g,
    (full) => mask(full),
  );

  // 9. Fix CommonMark CJK punctuation-flanked **...** emphasis delimiter failures.
  out = out.replace(
    /\*\*([^\s*](?:[^*\n]*?[^\s*])?)\*\*/g,
    (full, inner: string, offset: number, src: string) => {
      const prevChar = offset > 0 ? src[offset - 1] : '';
      const nextChar =
        offset + full.length < src.length ? src[offset + full.length] : '';
      const openIssue =
        OPEN_ADJACENT_PUNCT_RE.test(inner) && prevChar.length > 0 && CJK_OR_WORD_RE.test(prevChar);
      const closeIssue =
        CLOSE_ADJACENT_PUNCT_RE.test(inner) && nextChar.length > 0 && CJK_OR_WORD_RE.test(nextChar);
      if (openIssue || closeIssue) {
        return `<strong>${inner}</strong>`;
      }
      return full;
    },
  );

  return out;
}

/**
 * Normalize LLM- and user-authored Markdown so CommonMark + remark-math + KaTeX
 * reliably render formulas (single-line $$...\tag{}$$, \[...\], \(...\), attached
 * $$\begin{aligned}...\end{aligned}$$, bare equation/align environments, and
 * CJK punctuation-adjacent **...** emphasis) while keeping code blocks untouched.
 */
export function normalizeRichMarkdown(
  markdown: string,
  options?: NormalizeRichMarkdownOptions,
): string {
  if (!markdown) return markdown;

  const base = options?.unwrapOuterMarkdownFence
    ? unwrapOuterMarkdownFence(markdown)
    : markdown.replace(/\r\n?/g, '\n');

  const { mask, restore } = makePlaceholderFactory(base);
  const segments = splitProtectedCodeSegments(base);

  const normalizedSegments = segments.map((seg) =>
    seg.isProtected ? seg.text : normalizeProseSegment(seg.text, mask),
  );

  return restore(normalizedSegments.join('\n'));
}
