/**
 * Extracts PDF download URL and academic metadata from the current web page.
 * Executed on-demand via chrome.scripting.executeScript when popup opens.
 */
function foxReaderExtractPageInfo() {
  const url = window.location.href;
  const contentType = (document.contentType || '').toLowerCase();

  const getMetas = (name) =>
    Array.from(document.querySelectorAll(`meta[name="${name}"], meta[property="${name}"]`))
      .map((el) => (el.getAttribute('content') || '').trim())
      .filter(Boolean);

  const firstMeta = (names) => {
    for (const name of names) {
      const vals = getMetas(name);
      if (vals.length > 0) return vals[0];
    }
    return '';
  };

  const toAbsoluteUrl = (raw) => {
    if (!raw) return '';
    try {
      return new URL(raw, url).toString();
    } catch {
      return '';
    }
  };

  let pdfUrl = '';
  if (contentType === 'application/pdf') {
    pdfUrl = url;
  }

  if (!pdfUrl) {
    const metaPdf = firstMeta(['citation_pdf_url', 'bepress_citation_pdf_url', 'eprints.document_url']);
    if (metaPdf) {
      pdfUrl = toAbsoluteUrl(metaPdf);
    }
  }

  let arxivId = firstMeta(['citation_arxiv_id']);
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    if (host === 'arxiv.org' || host.endsWith('.arxiv.org')) {
      const m = /^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/.exec(parsed.pathname);
      if (m) {
        arxivId = arxivId || m[1];
        if (!pdfUrl) pdfUrl = `https://arxiv.org/pdf/${m[1]}.pdf`;
      }
    } else if (!pdfUrl && host === 'openreview.net' && parsed.pathname === '/forum') {
      const forumId = parsed.searchParams.get('id');
      if (forumId) pdfUrl = `https://openreview.net/pdf?id=${encodeURIComponent(forumId)}`;
    } else if (!pdfUrl && host === 'aclanthology.org') {
      const aclMatch = /^\/([A-Za-z0-9.-]+?)\/?$/.exec(parsed.pathname);
      if (aclMatch && !aclMatch[1].endsWith('.pdf')) {
        pdfUrl = `https://aclanthology.org/${aclMatch[1]}.pdf`;
      }
    } else if (!pdfUrl && host === 'huggingface.co') {
      const hfMatch = /^\/papers\/([0-9]+\.[0-9]+(?:v\d+)?)\/?$/.exec(parsed.pathname);
      if (hfMatch) {
        arxivId = arxivId || hfMatch[1];
        pdfUrl = `https://arxiv.org/pdf/${hfMatch[1]}.pdf`;
      }
    }
  } catch {
    // Ignore malformed URLs
  }

  if (!pdfUrl) {
    const links = Array.from(document.querySelectorAll('a[href]'));
    for (const link of links) {
      const href = link.getAttribute('href') || '';
      const abs = toAbsoluteUrl(href);
      if (!abs) continue;
      let pathname = '';
      try {
        pathname = new URL(abs).pathname;
      } catch {
        // Ignore malformed URL
      }
      if (/\.pdf(?:[?#].*)?$/i.test(abs) || /\/pdf(?:\/|$)/i.test(pathname)) {
        pdfUrl = abs;
        break;
      }
    }
  }

  const citationTitle = firstMeta(['citation_title', 'dc.title', 'og:title']);
  const pageTitle = (document.title || '').replace(/\s*[-|]\s*(arXiv|OpenReview|ACL Anthology).*$/i, '').trim();
  const title = citationTitle || pageTitle;

  const authorList = getMetas('citation_author');
  const authors = authorList.join(', ');

  const dateStr = firstMeta(['citation_publication_date', 'citation_date', 'citation_year', 'dc.date']);
  const yearMatch = /\b(19|20)\d{2}\b/.exec(dateStr);
  const year = yearMatch ? Number.parseInt(yearMatch[0], 10) : null;

  const doi = firstMeta(['citation_doi', 'dc.identifier']).replace(/^doi:\s*/i, '').trim();
  const venue = firstMeta([
    'citation_conference_title',
    'citation_journal_title',
    'citation_booktitle',
  ]);

  let fileName = '';
  if (pdfUrl) {
    try {
      const u = new URL(pdfUrl);
      const lastSeg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
      if (lastSeg) {
        fileName = /\.pdf$/i.test(lastSeg) ? lastSeg : `${lastSeg}.pdf`;
      }
    } catch {
      // Ignore
    }
  }
  if (!fileName && title) {
    fileName = `${title.slice(0, 80).replace(/[<>:"/\\|?*]/g, '_')}.pdf`;
  }

  return {
    pdfUrl,
    title,
    authors,
    year,
    doi,
    arxivId,
    venue,
    sourceUrl: url,
    fileName: fileName || 'paper.pdf',
  };
}

globalThis.foxReaderExtractPageInfo = foxReaderExtractPageInfo;
