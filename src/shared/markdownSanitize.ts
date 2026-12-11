export const ALLOWED_INLINE_STYLE_PROPERTIES = new Set<string>([
  'color',
  'background',
  'background-color',
  'font-size',
  'font-weight',
  'font-style',
  'font-family',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration',
  'text-transform',
  'vertical-align',
  'white-space',
  'word-break',
  'overflow-wrap',
  'overflow',
  'overflow-x',
  'overflow-y',
  'width',
  'min-width',
  'max-width',
  'height',
  'min-height',
  'max-height',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-width',
  'border-style',
  'border-color',
  'border-collapse',
  'border-spacing',
  'border-radius',
  'table-layout',
  'display',
  'opacity',
  'box-sizing',
]);

const DANGEROUS_STYLE_VALUE_RE =
  /(url\s*\(|image-set\s*\(|-webkit-image-set\s*\(|cross-fade\s*\(|\bsrc\s*\(|expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:|@import|\/\*|\*\/|\\|<|>|\{|\})/i;

/**
 * Filter inline CSS declarations down to an explicit visual/layout allowlist so
 * raw HTML tables keep colors, borders, alignments, and overflow wrappers
 * while blocking CSS injection vectors (url(), expression(), javascript:, etc.).
 */
export function sanitizeInlineStyle(rawStyle: string): string {
  if (typeof rawStyle !== 'string' || !rawStyle.trim()) return '';

  const kept: string[] = [];
  for (const decl of rawStyle.split(';')) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;

    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    if (!ALLOWED_INLINE_STYLE_PROPERTIES.has(prop)) continue;
    if (DANGEROUS_STYLE_VALUE_RE.test(val)) continue;

    kept.push(`${prop}: ${val}`);
  }

  return kept.join('; ');
}

export interface MarkdownSanitizeSchemaLike {
  ancestors?: Record<string, unknown> | null;
  attributes?: Record<string, unknown[] | null | undefined> | null;
  clobber?: string[] | null;
  clobberPrefix?: string | null;
  protocols?: Record<string, string[] | null | undefined> | null;
  required?: Record<string, unknown> | null;
  strip?: string[] | null;
  tagNames?: string[] | null;
}

const EXTRA_SAFE_TAGS = [
  'u',
  'mark',
  'small',
  'center',
  'colgroup',
  'col',
  'caption',
  'figure',
  'figcaption',
  'abbr',
  'cite',
  'dfn',
  'time',
  'wbr',
  'bdi',
  'bdo',
] as const;

const EXTRA_GLOBAL_ATTRIBUTES = ['style', 'align', 'valign', 'dir', 'title', 'lang'] as const;

export function createMarkdownSanitizeSchema<T extends MarkdownSanitizeSchemaLike>(baseSchema: T): T {
  const baseTagNames = Array.isArray(baseSchema.tagNames) ? baseSchema.tagNames : [];
  const baseAttributes = baseSchema.attributes ?? {};
  const baseGlobalAttrs = Array.isArray(baseAttributes['*']) ? baseAttributes['*'] : [];
  const baseAnchorAttrs = Array.isArray(baseAttributes.a) ? baseAttributes.a : [];
  const baseDivAttrs = Array.isArray(baseAttributes.div) ? baseAttributes.div : [];
  const baseImgAttrs = Array.isArray(baseAttributes.img) ? baseAttributes.img : [];
  const baseTableAttrs = Array.isArray(baseAttributes.table) ? baseAttributes.table : [];
  const baseHrefProtocols = Array.isArray(baseSchema.protocols?.href)
    ? baseSchema.protocols.href
    : ['http', 'https', 'mailto'];
  const baseStrip = Array.isArray(baseSchema.strip) ? baseSchema.strip : ['script'];

  const dedupe = <V>(items: readonly V[]): V[] => Array.from(new Set(items));

  return {
    ...baseSchema,
    tagNames: dedupe([...baseTagNames, ...EXTRA_SAFE_TAGS]),
    strip: dedupe([...baseStrip, 'script', 'style']),
    protocols: {
      ...baseSchema.protocols,
      href: dedupe([...baseHrefProtocols, 'foxpage']),
      src: ['http', 'https'],
    },
    attributes: {
      ...baseAttributes,
      '*': dedupe([...baseGlobalAttrs, ...EXTRA_GLOBAL_ATTRIBUTES]),
      a: dedupe([...baseAnchorAttrs, 'target', 'rel']),
      code: [['className', /^language-[a-z0-9_+-]+$/i, 'math-inline', 'math-display']],
      span: [['className', 'math', 'math-inline', 'math-display']],
      div: dedupe([...baseDivAttrs, ['className', 'math', 'math-display']]),
      th: ['rowSpan', 'colSpan', 'scope', 'width', 'align', 'valign'],
      td: ['rowSpan', 'colSpan', 'scope', 'width', 'align', 'valign'],
      table: dedupe([...baseTableAttrs, 'width', 'cellPadding', 'cellSpacing', 'border', 'align']),
      col: ['span', 'width'],
      colgroup: ['span', 'width'],
      img: dedupe([...baseImgAttrs, 'width', 'height', 'align']),
    },
  };
}
