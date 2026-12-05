import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  parsePdfHeaderFromPage1,
  type PdfInfoMetadata,
  type PdfTextItem,
} from './pdfMetadata';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export { pdfjsLib };

export function getPaperPdfUrl(sha256: string): string {
  return `foxpdf://paper/${sha256}.pdf`;
}

export function getSnapshotUrl(snapshotPath: string): string {
  return `foxpdf://snapshot/${snapshotPath}`;
}

export function getPdfDocumentOptions(sha256: string) {
  return {
    url: getPaperPdfUrl(sha256),
    cMapUrl: 'foxpdf://assets/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'foxpdf://assets/standard_fonts/',
    wasmUrl: 'foxpdf://assets/wasm/',
    iccUrl: 'foxpdf://assets/iccs/',
    rangeChunkSize: 65536,
    verbosity: pdfjsLib.VerbosityLevel.ERRORS,
  };
}

export interface ExtractedPdfInfo {
  pageCount: number;
  title?: string;
  authors?: string;
  affiliations?: string;
  year?: number | null;
  doi?: string;
  arxivId?: string;
}

export async function extractPdfMetadata(sha256: string): Promise<ExtractedPdfInfo | null> {
  const loadingTask = pdfjsLib.getDocument(getPdfDocumentOptions(sha256));

  try {
    const doc = await loadingTask.promise;
    const pageCount = doc.numPages;
    const infoMeta: PdfInfoMetadata = {};

    try {
      const meta = await doc.getMetadata();
      const info = meta?.info as Record<string, unknown> | undefined;
      if (info) {
        if (typeof info.Title === 'string') infoMeta.title = info.Title;
        if (typeof info.Author === 'string') infoMeta.authors = info.Author;
        if (typeof info.CreationDate === 'string') infoMeta.creationDate = info.CreationDate;
      }
    } catch {
      // Ignore metadata dictionary errors on non-standard PDFs
    }

    let page1Items: PdfTextItem[] = [];
    let page1Height = 792;

    if (pageCount >= 1) {
      try {
        const page = await doc.getPage(1);
        const viewport = page.getViewport({ scale: 1 });
        page1Height = viewport.height;
        const textContent = await page.getTextContent();
        page1Items = (textContent.items as Array<Record<string, unknown>>)
          .filter((item) => typeof item.str === 'string' && item.str.length > 0 && Array.isArray(item.transform))
          .map((item) => {
            const tr = item.transform as number[];
            return {
              str: item.str as string,
              x: tr[4] ?? 0,
              y: tr[5] ?? 0,
              h: Math.abs((typeof item.height === 'number' ? item.height : tr[3]) ?? 0),
              w: Math.abs(typeof item.width === 'number' ? item.width : 0),
            };
          });
      } catch {
        // Fallback cleanly to PDF Info dictionary when Page 1 text extraction fails
      }
    }

    const parsed = parsePdfHeaderFromPage1(page1Items, page1Height, infoMeta);
    await doc.destroy();
    return {
      pageCount,
      ...parsed,
    };
  } catch {
    await loadingTask.destroy().catch(() => undefined);
    return null;
  }
}

export interface ExtractedPaperTextResult {
  text: string;
  extractedPages: number;
  totalPages: number;
  truncated: boolean;
}

const MAX_TEXT_CACHE_ENTRIES = 12;
const extractedTextCache = new Map<string, ExtractedPaperTextResult>();

function formatPdfPageTextItems(rawItems: Array<Record<string, unknown>>): string {
  const parts: string[] = [];
  let prevY: number | null = null;

  for (const item of rawItems) {
    const str = typeof item.str === 'string' ? item.str : '';
    const hasEol = item.hasEOL === true;
    const transform = Array.isArray(item.transform) ? (item.transform as number[]) : null;
    const y = transform ? transform[5] : null;

    if (prevY !== null && y !== null && Math.abs(y - prevY) > 6 && parts.length > 0) {
      const last = parts[parts.length - 1];
      if (!last.endsWith('\n')) parts.push('\n');
    }

    if (str.length > 0) {
      if (
        parts.length > 0 &&
        !parts[parts.length - 1].endsWith('\n') &&
        !parts[parts.length - 1].endsWith(' ') &&
        !str.startsWith(' ') &&
        !/^[,.;:!?)\]]/.test(str)
      ) {
        parts.push(' ');
      }
      parts.push(str);
    }

    if (hasEol) {
      parts.push('\n');
    }
    if (y !== null) {
      prevY = y;
    }
  }

  return parts
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Extracts readable full-paper text annotated with `[P.x]` page markers for grounded LLM analysis.
 * Results are LRU-cached per `sha256` so follow-up turns in the same paper require zero re-parsing.
 */
export async function extractPdfFullTextWithPages(
  sha256: string,
  maxChars = 90_000,
): Promise<ExtractedPaperTextResult> {
  const cacheKey = `${sha256}:${maxChars}`;
  const cached = extractedTextCache.get(cacheKey);
  if (cached) {
    extractedTextCache.delete(cacheKey);
    extractedTextCache.set(cacheKey, cached);
    return cached;
  }

  const loadingTask = pdfjsLib.getDocument(getPdfDocumentOptions(sha256));
  const doc = await loadingTask.promise;

  try {
    const totalPages = doc.numPages;
    const pageBlocks: string[] = [];
    let totalChars = 0;
    let extractedPages = 0;
    let truncated = false;

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      const page = await doc.getPage(pageNum);
      const textContent = await page.getTextContent();
      const pageText = formatPdfPageTextItems(textContent.items as Array<Record<string, unknown>>);
      if (!pageText) {
        extractedPages = pageNum;
        continue;
      }

      const block = `--- [P.${pageNum}] ---\n${pageText}`;
      if (totalChars + block.length > maxChars) {
        const remaining = maxChars - totalChars;
        if (remaining > 300) {
          pageBlocks.push(`${block.slice(0, remaining)}\n...[本页内容已达上下文上限并截断]`);
          extractedPages = pageNum;
        }
        truncated = true;
        break;
      }

      pageBlocks.push(block);
      totalChars += block.length + 2;
      extractedPages = pageNum;
    }

    const result: ExtractedPaperTextResult = {
      text: pageBlocks.join('\n\n'),
      extractedPages,
      totalPages,
      truncated,
    };

    if (extractedTextCache.size >= MAX_TEXT_CACHE_ENTRIES) {
      const oldestKey = extractedTextCache.keys().next().value;
      if (oldestKey) extractedTextCache.delete(oldestKey);
    }
    extractedTextCache.set(cacheKey, result);
    return result;
  } finally {
    await doc.destroy().catch(() => undefined);
  }
}
