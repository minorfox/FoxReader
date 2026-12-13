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
import { normalizeRichMarkdown, unwrapOuterMarkdownFence } from ${JSON.stringify(
    path.resolve('src/shared/markdownNormalize.ts'),
  )};
import { transformNotePageLinks } from ${JSON.stringify(
    path.resolve('src/renderer/lib/notePageLinks.ts'),
  )};

export { normalizeRichMarkdown, sanitizeInlineStyle, transformNotePageLinks, unwrapOuterMarkdownFence };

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

    const {
      normalizeRichMarkdown,
      renderMarkdownHtml,
      sanitizeInlineStyle,
      transformNotePageLinks,
      unwrapOuterMarkdownFence,
    } = await import(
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

    // 6. Real LLM screenshot regression: single-line $$ ... \tag{2} $$ & $$ ... \tag{3} $$ + [P.7]
    const screenshotSample = `
“研究自动化方程”两式 [P.7] 。

**(i) 想法生产函数**（Romer 1990 / Jones 1995 风格）[P.7]：

$$\\frac{\\dot{Q}_t}{Q_t} = \\bar{q}\\, R_t^{\\lambda} Q_t^{-\\beta} \\tag{2}$$

其中 $\\lambda \\in (0, 1]$ 为当期研究投入的回报（$< 1$ 表示递减），$\\beta$ 为“想法越来越难找”的强度 [P.8]。取对数求导得

$$\\frac{d\\ln g_{Qt}}{dt} = \\lambda g_{Rt} - \\beta g_{Qt} \\tag{3}$$

**(ii) 研究自动化方程**：$R_t = F(Q_t K_t, L_t)$，能...
`;
    const screenshotRendered = renderMarkdownHtml(
      transformNotePageLinks(normalizeRichMarkdown(screenshotSample)),
    );
    assert.equal(screenshotRendered.includes('katex-error'), false);
    assert.equal(screenshotRendered.includes('#cc0000'), false);
    assert.equal((screenshotRendered.match(/class="katex-display"/g) || []).length, 2);
    assert.match(screenshotRendered, /\(2\)/);
    assert.match(screenshotRendered, /\(3\)/);
    assert.match(screenshotRendered, /href="#fox-page-7"/);
    assert.match(screenshotRendered, /href="#fox-page-8"/);
    assert.match(screenshotRendered, /class="katex"/);

    // 7. Single-line $$ ... \tag{2} $$ with trailing [P.7] on the same line
    const trailingPageHtml = renderMarkdownHtml(
      transformNotePageLinks(
        normalizeRichMarkdown('$$\\frac{a}{b} = c \\tag{2}$$ [P.7]'),
      ),
    );
    assert.equal(trailingPageHtml.includes('katex-error'), false);
    assert.match(trailingPageHtml, /class="katex-display"/);
    assert.match(trailingPageHtml, /href="#fox-page-7"/);

    // 8. Attached multi-line aligned + blockquote + list-indented equations
    const attachedHtml = renderMarkdownHtml(
      normalizeRichMarkdown(
        [
          '$$\\begin{aligned}',
          'a &= b \\\\',
          'c &= d \\tag{4}',
          '\\end{aligned}$$',
          '',
          '> $$\\frac{x}{y} = z \\tag{5}$$',
          '',
          '- 推导：$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2} \\tag{6}$$',
        ].join('\n'),
      ),
    );
    assert.equal(attachedHtml.includes('katex-error'), false);
    assert.equal((attachedHtml.match(/class="katex-display"/g) || []).length, 3);
    assert.match(attachedHtml, /<blockquote>/);
    assert.match(attachedHtml, /<ul>/);

    // 9. LaTeX \[ ... \] & \( ... \) conversion + non-math bracket negative test
    const bracketRendered = renderMarkdownHtml(
      normalizeRichMarkdown(
        [
          '参考文献 \\[1\\] 指出参数满足 \\(\\alpha + \\beta = 1\\)。',
          '',
          '\\[',
          '\\frac{E}{m} = c^2 \\tag{7}',
          '\\]',
          '',
          '行内公式：\\[a^2 + b^2 = c^2\\]',
        ].join('\n'),
      ),
    );
    assert.equal(bracketRendered.includes('katex-error'), false);
    assert.match(bracketRendered, /参考文献 \[1\] 指出参数满足/);
    assert.equal((bracketRendered.match(/class="katex-display"/g) || []).length, 2);
    assert.match(bracketRendered, /class="katex"/);

    // 10. Bare LaTeX environments (equation, align, multline -> gather)
    const bareEnvRendered = renderMarkdownHtml(
      normalizeRichMarkdown(
        [
          '\\begin{equation}',
          '\\frac{a}{b} = c',
          '\\end{equation}',
          '',
          '\\begin{multline}',
          'x = 1 + 2 \\\\',
          '+ 3',
          '\\end{multline}',
        ].join('\n'),
      ),
    );
    assert.equal(bareEnvRendered.includes('katex-error'), false);
    assert.equal((bareEnvRendered.match(/class="katex-display"/g) || []).length, 2);

    // 11. Inline single-dollar with \tag{...} fallback
    const inlineTagRendered = renderMarkdownHtml(
      normalizeRichMarkdown('根据核心等式 $x_t = y_t \\tag{9}$ 可知结论成立。'),
    );
    assert.equal(inlineTagRendered.includes('katex-error'), false);
    assert.match(inlineTagRendered, /class="katex"/);
    assert.equal(inlineTagRendered.replace(/<[^>]+>/g, '').includes('(9)'), true);

    // 12. CJK punctuation-flanked bold **...** + outer ```markdown fence unwrapping
    const cjkBoldRendered = renderMarkdownHtml(
      normalizeRichMarkdown('参见**“研究自动化方程”**两式与**想法生产函数（1995）**指出：'),
    );
    assert.equal(cjkBoldRendered.includes('**'), false);
    assert.match(cjkBoldRendered, /<strong>“研究自动化方程”<\/strong>两式与/);
    assert.match(cjkBoldRendered, /<strong>想法生产函数（1995）<\/strong>指出/);

    const wrappedReply = '```markdown\n# 标题\n\n$$a = b \\tag{10}$$\n```';
    assert.equal(unwrapOuterMarkdownFence(wrappedReply), '# 标题\n\n$$a = b \\tag{10}$$');
    const twoBlockReply = '```markdown\na\n```\n\n```ts\nconst x = 1;\n```';
    assert.equal(unwrapOuterMarkdownFence(twoBlockReply), twoBlockReply);

    const wrappedRendered = renderMarkdownHtml(
      normalizeRichMarkdown(wrappedReply, { unwrapOuterMarkdownFence: true }),
    );
    assert.equal(wrappedRendered.includes('<pre>'), false);
    assert.match(wrappedRendered, /<h1>标题<\/h1>/);
    assert.match(wrappedRendered, /class="katex-display"/);

    // 13. Fenced & inline code blocks must remain untouched (dollar replacement safety check)
    const codeProtectedMd = [
      '示例行内代码：`$$\\frac{a}{b} \\tag{2}$$` 与 `\\(x^2\\)` 与 `**“加粗”**两`。',
      '',
      '```latex',
      '$$\\frac{\\dot{Q}_t}{Q_t} = \\bar{q} \\tag{2}$$',
      '\\[x + y\\]',
      '```',
    ].join('\n');
    const codeNormalized = normalizeRichMarkdown(codeProtectedMd);
    assert.equal(codeNormalized.includes('`$$\\frac{a}{b} \\tag{2}$$`'), true);
    assert.equal(codeNormalized.includes('`\\(x^2\\)`'), true);
    assert.equal(codeNormalized.includes('`**“加粗”**两`'), true);
    assert.equal(
      codeNormalized.includes('```latex\n$$\\frac{\\dot{Q}_t}{Q_t} = \\bar{q} \\tag{2}$$\n\\[x + y\\]\n```'),
      true,
    );

    // 14. Existing HTML table + normal GFM pipeline regression check
    const rawTableHtml = renderMarkdownHtml(normalizeRichMarkdown(tableMd));
    assert.match(rawTableHtml, /<div class="fox-table-scroll"><table /);
    assert.match(rawTableHtml, /<u>45\.45<\/u><sup>†<\/sup>/);

    // 15. GM QA regressions: multi-formula same line, inequality `<` inside CJK bold, fenced note append
    const sameLineTwoTags = renderMarkdownHtml(
      normalizeRichMarkdown('$$a = b \\tag{1}$$ 和 $$c = d \\tag{2}$$'),
    );
    assert.equal(sameLineTwoTags.includes('katex-error'), false);
    assert.equal((sameLineTwoTags.match(/class="katex-display"/g) || []).length, 2);
    assert.equal(sameLineTwoTags.includes('和'), true);

    const sameLineInlineThenTag = renderMarkdownHtml(
      normalizeRichMarkdown('对比 $$ x = 1 $$ 与 $$ y = 2 \\tag{2} $$'),
    );
    assert.equal(sameLineInlineThenTag.includes('katex-error'), false);
    assert.equal((sameLineInlineThenTag.match(/class="katex-display"/g) || []).length, 1);
    assert.equal((sameLineInlineThenTag.match(/class="katex"/g) || []).length, 2);
    assert.equal(sameLineInlineThenTag.includes('对比'), true);
    assert.equal(sameLineInlineThenTag.includes('与'), true);

    const cjkBoldWithAngle = renderMarkdownHtml(
      normalizeRichMarkdown('参见**“x < 1”**且 y > 0 时成立'),
    );
    assert.equal(cjkBoldWithAngle.includes('**'), false);
    assert.match(cjkBoldWithAngle, /<strong>“x &lt; 1”<\/strong>且 y &gt; 0 时成立/);

    const fencedReply = '```markdown\n$$\n\\frac{a}{b} = c \\tag{11}\n$$\n\n见 [P.2] 说明。\n```';
    const appendedNoteMd = `## AI 全文速读总结\n\n${unwrapOuterMarkdownFence(fencedReply).trim()}`;
    const appendedNoteHtml = renderMarkdownHtml(
      transformNotePageLinks(normalizeRichMarkdown(appendedNoteMd)),
    );
    assert.equal(appendedNoteHtml.includes('<pre>'), false);
    assert.match(appendedNoteHtml, /class="katex-display"/);
    assert.match(appendedNoteHtml, /href="#fox-page-2"/);

    console.log('ALL_MARKDOWN_TESTS_PASSED');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
