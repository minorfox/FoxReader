import type { PluggableList } from 'unified';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import rehypeKatex from 'rehype-katex';
import { createMarkdownSanitizeSchema, sanitizeInlineStyle } from '../../shared/markdownSanitize';

interface HastNodeLike {
  type?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
}

function sanitizeHastNodeStyles(node: HastNodeLike): void {
  if (node.type === 'element' && node.properties && typeof node.properties.style === 'string') {
    const cleaned = sanitizeInlineStyle(node.properties.style);
    if (cleaned) {
      node.properties.style = cleaned;
    } else {
      delete node.properties.style;
    }
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      sanitizeHastNodeStyles(child);
    }
  }
}

export function rehypeSanitizeInlineStyles() {
  return (tree: HastNodeLike) => {
    sanitizeHastNodeStyles(tree);
    return tree;
  };
}

export const markdownSanitizeSchema = createMarkdownSanitizeSchema(defaultSchema);

export const MARKDOWN_REMARK_PLUGINS: PluggableList = [remarkGfm, remarkMath];

// Order matters: parse raw HTML -> sanitize tags/attrs/protocols -> sanitize inline CSS -> render KaTeX.
export const MARKDOWN_REHYPE_PLUGINS: PluggableList = [
  rehypeRaw,
  [rehypeSanitize, markdownSanitizeSchema],
  rehypeSanitizeInlineStyles,
  rehypeKatex,
];
