# Changelog

All notable changes to **FoxReader** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.5.7] - 2026-12-23

### Added

- Added `Ctrl + 滚轮` (`Cmd + 滚轮` / trackpad pinch) zoom in and out support across both `PdfReader` (`25%–300%`, `±10%` per wheel step) and `MarkdownReader` (`75%–200%`, `±10%` per wheel step) using native non-passive wheel listeners so whole-window Chromium zoom is blocked.
- Added `Ctrl/Cmd + =` / `+`, `Ctrl/Cmd + -`, and `Ctrl/Cmd + 0` (reset `100%`) keyboard zoom shortcuts with editable-target guards (`<input>`, `<textarea>`, `<select>`, `contentEditable`), plus cursor-anchored scroll preservation for PDFs and scroll-ratio preservation for Markdown documents.
- Added `scripts/test-zoom.mjs` (`npm run test:zoom`) and wired it into `AGENTS.md` and `.github/workflows/release.yml`.

### Fixed

- Fixed Markdown document scaling having no visual effect on rendered text by changing `.fox-markdown-doc` font sizing from root-relative `0.96rem` to parent-relative `0.96em` in `src/renderer/index.css` (and raised Markdown zoom upper bound from `160%` to `200%`).
- Fixed `PdfReader` and `MarkdownReader` zoom-anchor/ratio restoration guards (`pendingZoomAnchorRef`, `pendingZoomRatioRef`, `isRestoringRef`, `fitWidthRef`) so boundary `Ctrl+Wheel` events never leave stale scroll positions, `fitWidth` exits cleanly on wheel/toolbar zoom, and explicit zoom changes always persist to SQLite.
- Removed macOS View menu `resetZoom` / `zoomIn` / `zoomOut` roles so `Cmd+0` / `Cmd+=` / `Cmd+-` reach the reader directly.

## [0.5.6] - 2026-12-13

### Fixed

- Fixed LLM-generated Markdown and LaTeX display equations failing to render (showing red `#cc0000` KaTeX errors or raw syntax) when equations are emitted on a single `$$ ... \tag{2} $$` line, with attached lines (`$$\begin{aligned}...\end{aligned}$$`), multiple formulas on the same line, `\[...\]` / `\(...\)` LaTeX delimiters, bare `equation`/`align`/`gather`/`multline` environments, or CJK punctuation-adjacent `**...**` bold emphasis (including expressions containing `<` comparison operators), via `normalizeRichMarkdown` in [markdownNormalize.ts](src/shared/markdownNormalize.ts).
- Fixed outer ```` ```markdown ... ``` ```` wrappers emitted by LLMs breaking formula and `[P.x]` rendering when appended to「整篇笔记」or copied (`unwrapOuterMarkdownFence` applied at stream persistence, append-to-note, copy, and live preview).
- Fixed narrow right-sidebar KaTeX equation tag positioning (`.fox-markdown .katex-display > .katex > .katex-html > .tag`) so equation numbers `(2)`, `(3)` flow cleanly without overlapping formula content.

### Improved

- Updated `buildPaperSystemPrompt` in `src/main/llmCore.ts` and clipboard prompts in `AiAnalysisPanel.tsx` to instruct LLMs to emit multi-line `$$\n...\n$$` display blocks and standard `$...$` inline math.

## [0.5.5] - 2026-12-12

### Added

- Added a paper right-click context menu (`onContextMenu`) and hover「移动到文件夹」quick-action button in `LeftSidebar` supporting 1-click moves into nested folders or「未分类」, plus metadata edit, BibTeX copy, and delete shortcuts with viewport-clamped positioning.
- Added a batch mode「移动」dropdown in `LeftSidebar` backed by transactional `movePapersToFolder` (`papers:moveManyToFolder` IPC) so multiple selected papers can be filed into a folder in one step.

### Fixed

- Fixed synced AI analysis conversations and summaries (`paper_ai_messages` in `FoxReaderData/library.db`) being hidden behind the onboarding screen on devices without a local LLM API profile; synced history now renders with a compact local-API notice while keeping `[P.x]` jumps, copy, append-to-note, and delete working.
- Hardened Markdown inline CSS sanitization (`DANGEROUS_STYLE_VALUE_RE` in `src/shared/markdownSanitize.ts`) to also block `image-set()`, `-webkit-image-set()`, `cross-fade()`, and `src()`.

## [0.5.4] - 2026-12-09

### Fixed

- Fixed Markdown documents containing raw inline HTML (e.g., complex multi-row academic tables with `<div style="overflow-x: auto;">`, `<table>`, `<thead>`, `<th rowspan="2">`, `<th colspan="2">`, `<b>`, `<u>`, `<sup>`, and inline table row highlights) rendering as escaped HTML source text instead of formatted tables across `MarkdownReader`, `RightSidebar` note previews, and `AiAnalysisPanel`.
- Added strict defense-in-depth HTML & CSS sanitization (`rehype-raw` + `rehype-sanitize` schema + `sanitizeInlineStyle` allowlist) preserving KaTeX math (`remark-math` + `rehype-katex`), `#fox-page-N` jumps, and table layout/colors while stripping `<script>`, `<style>`, `<iframe>`, `on*` handlers, `javascript:`/`data:` links, and unsafe CSS (`url()`, `expression()`, `position`, `z-index`).
- Hardened direct external-link button clicks (`GitHub` and release links) in `SettingsModal` with `.catch(() => undefined)` so handled failures do not surface unhandled Promise rejections.

### Improved

- Added `rankOpenAiModels` in `listOpenAiModels` to deprioritize internal `cmaas-*`/`ft:` prefixes and non-chat modalities (`embedding`, `rerank`, `cosyvoice`, `wanx`, etc.) so mainstream chat/reasoning models (such as `qwen-plus`) rank first.
- Added a live keyword filter input and expandable (>40 item) chip selector for fetched LLM models in `SettingsModal`.
- Added `.fox-table-scroll` responsive horizontal scrolling containers around tables across all Markdown views.

## [0.5.3] - 2026-12-06

### Fixed

- Fixed external browser links silently failing to open on Windows hosts where the running browser runs under a different UAC/UIPI integrity level (e.g., elevated Chrome vs. standard FoxReader) by prioritizing PowerShell `Start-Process` (`UseShellExecute = true`, URL passed safely via `$env:FOX_OPEN_URL`) ahead of direct executable spawn and shell fallbacks.
- Hardened `extractExecutableFromWindowsCommand` so malformed leading-quote command strings cannot fall through to unquoted regex matching.

## [0.5.2] - 2026-12-06

### Fixed

- Fixed external browser links silently failing to open on Windows 11 (when `shell.openExternal` resolves `undefined` without launching a tab) and macOS by resolving the user's default browser `.exe` via Windows Registry (`ProgId` -> `shell\open\command`) and launching it directly with `windowsHide: false`, and prioritizing `/usr/bin/open` on macOS (`xdg-open` on Linux) before falling back to `shell.openExternal`.

### Improved

- Removed the redundant permanent「复制网址」button next to API preset console links in `SettingsModal`, keeping the clean 1-click「去 XX 领 Key ↗」button with automatic clipboard fallback on actual errors.

## [0.5.1] - 2026-12-05

### Fixed

- Fixed external URL opening failure (e.g., API provider key console links in `SettingsModal`) on Windows 11 / elevated installs via protocol-validated `openExternalUrlSafely` with multi-stage OS fallbacks (`explorer.exe` / `rundll32.exe` / Chrome/Edge binary fallback on Windows, `/usr/bin/open` on macOS, `xdg-open` on Linux) and `BrowserWindow` `setWindowOpenHandler` / `will-navigate` interception.

### Improved

- Added 1-click「复制网址」button next to each API preset link, clipboard auto-copy + inline/toast fallback on external open failures (`ToastContainer` `z-[60]`), updated Edge Add-ons (`FoxReader Connector`) live / Chrome Web Store pending review instructions across Release template, `README.md`, and Settings modal, and added `AGENTS.md` pre-release QA gate.

## [0.5.0] - 2026-12-05

### Added

- Built-in **「AI 分析」** paper analysis panel in the right sidebar supporting both PDF and Markdown documents: 4 built-in 1-click academic presets (全文速读总结 / 方法与公式拆解 / 实验与消融审视 / 审稿优缺点评估), multi-turn SSE streaming chat with collapsible reasoning (`reasoning_content` / `<think>`), clickable `[P.x]` PDF page jumps, 1-click「追加到笔记」, and SQLite-persisted conversation history (`paper_ai_messages`) for OneDrive sync.
- Multi-source OpenAI-compatible LLM provider configuration in `SettingsModal` with Electron `safeStorage` local key encryption, model list auto-fetching, connection testing, 3-step beginner onboarding, built-in free/local presets (智谱 GLM-4-Flash, 硅基流动, Ollama, plus DeepSeek / 通义千问 / Kimi / OpenAI), and a zero-config Web AI fallback (1-click copy「模板 + 论文全文」and jump to DeepSeek / Kimi / 豆包 / ChatGPT).
- Horizontal drag-to-resize right sidebar (`300px–960px` with viewport-safe clamping, `localStorage` persistence, double-click default reset, and keyboard arrow/`Home` adjustment).
- OS default-app double-click open support for `.pdf` / `.md` / `.markdown` (cold-start argument queue, warm `second-instance` / macOS `open-file` handling, `electron-builder` `fileAssociations`, and automatic filter reset so opened files focus immediately).

### Improved

- Browser extension (`v0.5.0`) and local connector streaming overhaul: background silent import queue surviving popup close with MV3 Service Worker keepalive, toolbar badge & completion notifications, streaming PDF download with `%PDF-` early validation, streaming disk write + `O(1)` atomic rename in `FoxReaderData/pdfs/`, and per-stage download/storage timing breakdown.
- Upgraded right-sidebar Markdown note preview with `remark-math` + `rehype-katex` formula rendering.

### Fixed

- Fixed stuck window-wide file drag-and-drop overlay when dragging files outside the FoxReader window or dropping onto sidebar folders via capture-phase window drag tracking, viewport boundary detection, and an inactivity watchdog.

## [0.4.0] - 2026-12-01

### Added

- Local Loopback HTTP connector (`127.0.0.1:24861` with pairing token, `Host`/`Origin` CSRF protection, and live library refresh) plus a Chrome MV3 extension (`chrome-extension/`) for 1-click PDF and academic metadata capture into FoxReader.

### Improved

- In-app update check in `SettingsModal` now displays major changelog highlights for the new version directly in the update card, and GitHub Releases automatically include the version's `CHANGELOG.md` notes at the top of release descriptions and package `FoxReader-Chrome-Extension-<version>.zip`.

## [0.3.2] - 2026-11-27

### Fixed

- Persisted and restored Markdown reading scroll position (`last_scroll_ratio`) and font zoom (`last_zoom`) in SQLite so progress survives switches and restarts across Windows and macOS.
- Fixed PDF reading position resets caused by stale in-memory progress state on same-session switches, `IntersectionObserver` racing with initial page restore, unsaved debounced progress being dropped on quick switches or exit, and sub-page / single-page PDFs lacking scroll-ratio restoration.
- Added SQLite `PRAGMA busy_timeout = 8000`, startup transient lock retries, and conditional journal-mode checks to eliminate `SQLITE_BUSY` launch/write failures when `library.db` is synced by OneDrive/iCloud on macOS.
- Added single-instance window focus/recreation (`requestSingleInstanceLock`), deferred DB closing to `will-quit`, explicit `Enter`/IME handling with inline confirm button and error toasts for folder creation/renaming, and macOS CI `afterPack` ad-hoc `codesign`.

## [0.3.1] - 2026-11-26

### Improved

- Removed the redundant `文件夹` section label in the left sidebar and moved the create-root-folder button and top-level folder drop zone onto the `全部论文` row.
- Aligned the `未分类` row at the same hierarchy level and indentation as top-level folders under `全部论文`, with pixel-aligned right-side paper counts across all directory rows.

## [0.3.0] - 2026-11-26

### Added

- PDF built-in Outline (TOC) drawer with search filtering and lazy page resolution + caching in `PdfReader`.
- Academic metadata enrichment across arXiv API, OpenAlex, and Crossref (persisting `doi`, `arxivId`, `venue`, and official/synthesized `bibtex`), plus 1-click BibTeX copy on paper cards/right sidebar/metadata modal and batch `.bib` export with automatic citation key deduplication.
- Clickable `[P.12]` / `[第12页]` / `[label](#page=12)` page-jump links in Paper Notes preview and a 1-click `+ P.{page}` insert button while editing.
- Folder tree movement via drag-and-drop (drop onto target folders or onto the `文件夹` header to promote to top level) and a 1-click `移到上一级` hover button on nested folders, with cycle prevention.

### Improved

- Added fullscreen toggle (`Maximize` / `Minimize`, synced live with `F11` and OS fullscreen events) and fallback Settings gear access when the left sidebar is collapsed in `PdfReader`/`MarkdownReader`, decluttered the right-sidebar `文献信息` card header, and added a subtle top window border line.
- Removed duplicate `FoxReader` branding from the left sidebar with a clean 2-row header (`导入文档` / `设置` on row 1 and a full-width global search bar on row 2), while syncing the native window title bar dynamically to the active paper title.
- Removed the native window menu bar on Windows/Linux (`win.removeMenu()` + `Menu.setApplicationMenu(null)`), preventing `Alt+drag` PDF area selection from triggering menu focus while preserving `F11` fullscreen, `Ctrl+,` settings, and `Ctrl+O` import shortcuts; unified data-directory shortcuts (`pdfs/`), update checks, and GitHub link in the sidebar Settings button and `SettingsModal`, while keeping a localized Chinese system menu on macOS.
- Added atomic temporary-file copy during document import to prevent cloud sync clients from picking up half-written files, automatic managed-file repair when re-importing a duplicate paper whose local file is missing/empty, main-process file health diagnostics (`missing`, `.icloud` placeholder, `0`-byte), and 1-click SHA-256-verified original file relinking with retry/open-directory actions in the PDF and Markdown readers.

### Fixed

- Windows NSIS in-app silent update now launches the verified installer directly with `--updated /S --force-run` instead of spawning a detached `powershell.exe` helper (which exited early under Windows `DETACHED_PROCESS`), and cleans up temporary update installers on startup.
- Normalized Windows NSIS and portable `artifactName` in `package.json` (`FoxReader.Setup.${version}.${ext}` / `FoxReader.${version}.${ext}`) so `SHA256SUMS.txt` matches GitHub Release asset filenames, and added space-to-dot fallback normalization in `parseSha256Sums`.
- Markdown documents in `MarkdownReader` now automatically transition from `在读` to `已读` when scrolled to the bottom (or after a brief dwell for single-screen documents).
- Parent folders now aggregate recursive paper counts from all descendant subfolders and list descendant papers when selected.

## [0.2.3] - 2026-11-26

### Added

- In-app update download with progress tracking and SHA-256 verification against `SHA256SUMS.txt`: Windows NSIS installer supports 1-click silent update (`/S`) and automatic relaunch after closing SQLite/lock; Windows portable `.exe` prompts close-before-replace and locates the verified update before quitting; macOS selects and opens the architecture-matched `.dmg`.

## [0.2.2] - 2026-11-25

### Added

- Automatic reading status progression (`未读` -> `在读` on open, `在读` -> `已读` when reaching the final PDF page) plus 1-click status cycling on left sidebar cards and reader top toolbars.

### Performance

- Added HTTP byte-range (`206 Partial Content`) streaming for `foxpdf://paper/` and in-memory `foxpdf://assets/` caching in the main process.
- Removed eager full-document page scanning on load, tightened lazy render window to `currentPage ± 1` with `page.cleanup()`, capped Retina canvas DPR scaling (`<= 2x` / `<= 1.5x` above 150% zoom), and serialized background metadata extraction after initial page render.
- Hardened `foxpdf://` protocol handle lifecycle for Windows and macOS: short byte-range PDF slices close file handles immediately before returning `206`, full stream responses destroy cleanly on request abort (preventing Windows `EBUSY` locks), and `foxpdf://snapshot/` reads directly without `net.fetch(file://)`.

### Fixed

- Kept `pdfjs-dist/legacy/build/pdf.mjs` for Electron 39 (Chromium 142) compatibility where `Map.prototype.getOrInsertComputed` is unavailable, and added an Electron 39 runtime PDF rendering smoke test in `scripts/test-db.mjs`.

## [0.2.1] - 2026-11-25

### Added

- Read-only **Markdown** (`.md` / `.markdown`) document support: import/drag-drop alongside PDFs with automatic frontmatter/H1 metadata extraction, FTS5 full-text indexing, dedicated `MarkdownReader` (`remark-gfm` + `remark-math` / KaTeX math rendering, font zoom, `Ctrl+F` search, and selection copy/translation without PDF highlight overlays).

## [0.2.0] - 2026-11-25

### Added

- Batch paper selection (including `Shift + Click` range selection and Select All) and batch deletion in the left library sidebar.
- Automatic 3-tier PDF Page-1 title, author, affiliation, year, and DOI extraction on import (with offline re-extraction), replacing raw filenames with real paper titles while filtering publisher chrome and dirty metadata.
- Right-sidebar collapsible **「作者与机构」** card displaying clickable author and institution search chips (`affiliations` stored in SQLite + FTS5/CJK search with automatic schema migration) and an optional **「联网补全」** OpenAlex lookup button.
- Manual **「检查更新」** check in Settings (`SettingsModal`) querying GitHub Releases without auto-downloading binaries or breaking offline-first defaults.
- On-demand **selection translation** (`翻译` button with `ArrowUpDown` icon in the text selection bar), cleaning hyphenated PDF line breaks and translating via Youdao (with MyMemory fallback), supporting phonetic/explains preview, copy, and one-click save into highlight comments.

### Fixed

- Fixed opaque white outer background on Windows `.ico` (`build/icon.ico`) and renderer PNG (`src/renderer/assets/icon.png`) caused by non-premultiplied zero-alpha RGB bytes during icon downscaling in `scripts/generate-icons.mjs`, and tightened icon outer padding to ~3.5% per side.

## [0.1.0] - 2026-11-25

### Added (Release & Polish)

- Custom stylized fox-reading-paper desktop app icon (`build/icon.png`, `build/icon.ico`, `src/renderer/assets/icon.png`) embedded in Windows/macOS builds and UI header.
- GitHub Actions automated release workflow (`.github/workflows/release.yml`) building Windows (`.exe`) and macOS (`.dmg`/`.zip`) artifacts with SHA-256 checksums on version tags, plus GitHub Issue templates.

### Added (M3)

- Per-paper **Markdown summary notes** editor in the right sidebar (`整篇笔记` tab) with Edit/Preview toggle (`react-markdown` + `remark-gfm`) and 500ms debounced auto-save indexed by FTS5.
- **Tags system** (`tags`, `paper_tags`) with tag assignment in Metadata Modal, left sidebar tag pills with counts, tag filtering, deletion, and FTS5 indexing.
- **In-PDF `Ctrl+F` search** floating bar with full-document text scanning, match count (`i / N`), Prev/Next (`Shift+Enter` / `Enter`), and non-destructive highlight overlays.
- **Scenario B OneDrive sync hardening**: switched SQLite to `DELETE` journal mode (`PRAGMA wal_checkpoint(TRUNCATE)` + `PRAGMA journal_mode = DELETE`) to avoid lingering `-wal`/`-shm` files, and added `.foxreader.lock` multi-device occupancy warning modal.
- **Windows desktop packaging**: configured `electron-builder` (`npm.cmd run dist:win`) bundling `pdfjs-dist` CMaps/fonts/WASM/ICC via `extraResources` into NSIS installer and Portable `.exe`.

### Added (M2)

- Two-column PDF `Range.getClientRects()` cleaning & normalization (`[0, 1]`) for accurate text highlights (`src/renderer/lib/selection.ts`).
- 5-color text highlight floating bar (`yellow`, `green`, `blue`, `pink`, `purple`), "Highlight & Comment", and copy actions.
- Area box selection mode & `Alt + Drag` shortcut cropping rendered HiDPI canvas regions into `FoxReaderData/snapshots/<id>.png`.
- Right sidebar "批注与备注" tab with page/y-sorted cards, color/content filters, inline 500ms debounced comments, and color editing.
- Bidirectional navigation: click PDF highlight/area to open popover & highlight right card; click right card to smoothly scroll & pulse PDF highlight.
- Switched UI brand and interactive theme accents from amber to purple (`violet-*`).
- Added `foxpdf://assets/` protocol serving `pdfjs-dist` CMaps, standard fonts, WASM decoders, and ICC profiles for full CJK/Chinese PDF rendering and text extraction.

### Added (M1)

- Electron + React + TypeScript + Vite + Tailwind CSS desktop application scaffold with zero-native-build SQLite persistence (`node:sqlite` + WAL + FTS5).
- Configurable `FoxReaderData/` storage layout (`library.db`, read-only `pdfs/<sha256>.pdf`, `snapshots/`).
- Unified collapsible 3-pane workbench (`LeftSidebar`, `PdfReader`, `RightSidebar`).
- Multi-level folder tree CRUD (with safe deletion moving descendant papers to `未分类`), drag-and-drop paper archiving, and file/drag-drop PDF import with SHA-256 deduplication.
- Paper metadata editor, reading status filter, global search (FTS5 + CJK substring fallback), and `last_page` / `last_zoom` progress persistence.
- `pdfjs-dist` continuous vertical PDF reader with `IntersectionObserver` ±2-page lazy canvas & text-layer rendering, zoom presets, fit-to-width, and page jump.

## [0.0.1] - 2026-11-25

### Added

- Initialized open-source project baseline under MIT License (`LICENSE`, `README.md`, `CONTRIBUTING.md`, `.gitignore`, `CHANGELOG.md`).
- Added product requirements and architecture specification in `docs/PRD.md`.
