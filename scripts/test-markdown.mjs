import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';

async function main() {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'foxreader-md-test-'));
  const bundlePath = path.join(tempRoot, 'renderBundle.mjs');

  const entrySource = `
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ReactMarkdown from 'react-markdown';
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from ${JSON.stringify(
    path.resolve('src/renderer/lib/markdownPipeline.ts'),
  )};
import { sanitizeInlineStyle } from ${JSON.stringify(
    path.resolve('src/shared/markdownSanitize.ts'),
  )};

export { sanitizeInlineStyle };

export function renderMarkdownHtml(markdown: string): string {
  return renderToStaticMarkup(
    <ReactMarkdown
      remarkPlugins={MARKDOWN_REMARK_PLUGINS}
      rehypePlugins={MARKDOWN_REHYPE_PLUGINS}
      components={{
        table: ({ children, ...rest }) => (
          <div className="fox-table-scroll">
            <table {...rest}>{children}</table>
          </div>
        ),
      }}
    >
      {markdown}
    </ReactMarkdown>
  );
}
`;

  try {
    await esbuild.build({
      stdin: {
        contents: entrySource,
        resolveDir: path.resolve('.'),
        loader: 'tsx',
        sourcefile: 'renderEntry.tsx',
      },
      outfile: bundlePath,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      jsx: 'automatic',
      banner: {
        js: "import { createRequire as __foxCreateRequire } from 'node:module'; const require = __foxCreateRequire(import.meta.url);",
      },
    });

    const { renderMarkdownHtml, sanitizeInlineStyle } = await import(
      pathToFileURL(bundlePath).toString()
    );

    // 1. Unit tests for sanitizeInlineStyle
    assert.equal(
      sanitizeInlineStyle(
        'overflow-x: auto; -webkit-overflow-scrolling: touch; width: 100%; margin: 8px 0;',
      ),
      'overflow-x: auto; width: 100%; margin: 8px 0',
    );
    assert.equal(
      sanitizeInlineStyle(
        'position: fixed; z-index: 9999; background: url(javascript:alert(1)); color: #0f172a; border-bottom: 1.5px solid #0f172a',
      ),
      'color: #0f172a; border-bottom: 1.5px solid #0f172a',
    );
    assert.equal(sanitizeInlineStyle('background: expression(alert(1))'), '');
    assert.equal(
      sanitizeInlineStyle('background: image-set("https://evil.example/a.png" 1x); color: #059669'),
      'color: #059669',
    );
    assert.equal(
      sanitizeInlineStyle('background: cross-fade(url(a.png), url(b.png), 50%)'),
      '',
    );

    // 2. Complex academic HTML table rendering (matching user's BindGuard-RAG report)
    const tableMd = `
<b>表 1：MuSiQue 对比</b>（<b>加粗</b>，<u>下划线</u>）

<div style="overflow-x: auto; -webkit-overflow-scrolling: touch; width: 100%; margin: 8px 0;">
<table style="border-collapse: collapse; width: max-content; min-width: 100%; table-layout: auto; white-space: nowrap; font-size: 12px; line-height: 1.45; border-top: 2px solid #0f172a;">
  <thead>
    <tr style="border-bottom: 1px solid #cbd5e1; background: #f8fafc;">
      <th rowspan="2" style="text-align: left; padding: 6px 8px; border: 0;">方法</th>
      <th colspan="2" style="text-align: center; padding: 5px 7px; border: 0;">ACC ↑</th>
    </tr>
    <tr style="border-bottom: 1.5px solid #0f172a; background: #f8fafc;">
      <th style="text-align: center; padding: 4px 7px; border: 0;">1:1</th>
      <th style="text-align: center; padding: 4px 7px; border: 0;">1:3</th>
    </tr>
  </thead>
  <tbody>
    <tr style="background: #d1fae5; border-top: 1px solid #059669;">
      <td style="padding: 5px 8px; border: 0;"><b>CMIB v2</b></td>
      <td style="text-align: center; padding: 5px 7px; border: 0;"><u>45.45</u><sup>†</sup></td>
      <td style="text-align: center; padding: 5px 7px; border: 0;"><b>43.0</b></td>
    </tr>
  </tbody>
</table>
</div>
`;
    const tableHtml = renderMarkdownHtml(tableMd);
    assert.match(tableHtml, /<div class="fox-table-scroll"><table /);
    assert.match(tableHtml, /<thead>/);
    assert.match(tableHtml, /<tbody>/);
    assert.match(tableHtml, /<th[^>]*rowSpan="2"/i);
    assert.match(tableHtml, /<th[^>]*colSpan="2"/i);
    assert.match(tableHtml, /<b>CMIB v2<\/b>/);
    assert.match(tableHtml, /<u>45\.45<\/u><sup>†<\/sup>/);
    assert.match(tableHtml, /border-collapse:collapse/i);
    assert.match(tableHtml, /background:#d1fae5/i);
    assert.equal(tableHtml.includes('-webkit-overflow-scrolling'), false);
    assert.equal(tableHtml.includes('&lt;table'), false);
    assert.equal(tableHtml.includes('&lt;td'), false);

    // 3. KaTeX math alongside raw HTML must remain intact
    const mathAndHtmlMd = `
<div style="color: #0f172a">HTML header</div>

Inline math: $E = mc^2$

$$
\\frac{a}{b} + \\alpha
$$
`;
    const mathHtml = renderMarkdownHtml(mathAndHtmlMd);
    assert.match(mathHtml, /color:#0f172a/i);
    assert.equal(mathHtml.includes('$E = mc^2$'), false);
    assert.match(mathHtml, /class="katex"/);
    assert.match(mathHtml, /class="katex-display"/);

    // 4. Page-jump hash links (#fox-page-12) produced by transformNotePageLinks
    const pageLinkHtml = renderMarkdownHtml('See [P.12](#fox-page-12) for proof.');
    assert.match(pageLinkHtml, /href="#fox-page-12"/);

    // 5. XSS sanitization tests
    const xssMd = `
<script>window.__xss=1</script>
<style>body { display: none; }</style>
<img src="https://example.com/a.png" onerror="window.__xss=2" />
<iframe src="https://evil.example"></iframe>
<a href="javascript:alert(1)">bad</a>
<div style="position: fixed; z-index: 9999; background: url(javascript:alert(1)); color: #0f172a">safe text</div>
`;
    const xssHtml = renderMarkdownHtml(xssMd);
    assert.equal(xssHtml.includes('<script'), false);
    assert.equal(xssHtml.includes('<style'), false);
    assert.equal(xssHtml.includes('display: none'), false);
    assert.equal(xssHtml.includes('<iframe'), false);
    assert.equal(xssHtml.includes('onerror'), false);
    assert.equal(xssHtml.includes('javascript:'), false);
    assert.equal(xssHtml.includes('position:'), false);
    assert.equal(xssHtml.includes('z-index'), false);
    assert.equal(xssHtml.includes('url('), false);
    assert.match(xssHtml, /color:#0f172a/i);
    assert.match(xssHtml, /safe text/);

    console.log('ALL_MARKDOWN_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
