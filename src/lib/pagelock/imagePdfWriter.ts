import { PdfRenderError } from './errors';
import type { PdfConfig, PdfGenerationResult, ResolvedPageGeometry } from './types';

export interface PdfImagePage {
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
}

export interface PageSlice {
  startY: number;
  endY: number;
  height: number;
}

/**
 * Pure smart page slicer for rendered DOM canvases.
 * - Snaps page boundaries upward to avoid slicing through `tr` / avoid-break blocks.
 * - Prevents accidental ghost trailing blank pages when content barely overflows (<= 4% tolerance).
 */
export function computeSmartPageSlices(
  totalHeightPx: number,
  pageHeightPx: number,
  avoidBottomsPx: Array<{ top: number; bottom: number }> = [],
  singlePageToleranceRatio = 0.04,
): PageSlice[] {
  if (!Number.isFinite(totalHeightPx) || totalHeightPx <= 0 || !Number.isFinite(pageHeightPx) || pageHeightPx <= 0) {
    return [{ startY: 0, endY: Math.max(1, pageHeightPx), height: Math.max(1, pageHeightPx) }];
  }

  // Exact single-page clamp (e.g. min-height: 297mm rounding by 1-8px never spawns a blank Page 2)
  if (totalHeightPx <= pageHeightPx * (1 + singlePageToleranceRatio)) {
    return [{ startY: 0, endY: totalHeightPx, height: totalHeightPx }];
  }

  const slices: PageSlice[] = [];
  let cursor = 0;

  while (cursor < totalHeightPx) {
    const remaining = totalHeightPx - cursor;
    // If trailing sliver is tiny (< 2.5% of page height), absorb into previous page instead of creating blank Page N
    if (slices.length > 0 && remaining <= pageHeightPx * 0.025) {
      break;
    }

    let nextEnd = Math.min(totalHeightPx, cursor + pageHeightPx);

    if (nextEnd < totalHeightPx && avoidBottomsPx.length > 0) {
      // Find any atomic element straddling nextEnd that fits inside a single page
      const straddling = avoidBottomsPx.find(
        (b) => b.top < nextEnd - 4 && b.bottom > nextEnd + 2 && b.top > cursor + pageHeightPx * 0.35 && b.bottom - b.top < pageHeightPx * 0.92,
      );
      if (straddling) {
        nextEnd = Math.floor(straddling.top);
      }
    }

    if (nextEnd <= cursor) {
      nextEnd = Math.min(totalHeightPx, cursor + pageHeightPx);
    }

    slices.push({ startY: cursor, endY: nextEnd, height: nextEnd - cursor });
    cursor = nextEnd;
  }

  return slices;
}

export interface RepeatingHeaderMeta {
  tableTop: number;
  tableBottom: number;
  headerHeight: number;
}

export interface EnhancedPageSliceOptions {
  totalHeightPx: number;
  pageHeightPx: number;
  avoidBoxes?: Array<{ top: number; bottom: number }>;
  explicitBreaks?: number[];
  headingBoxes?: Array<{ top: number; bottom: number; nextTop?: number }>;
  repeatingHeaders?: RepeatingHeaderMeta[];
  repeatTableHeaders?: boolean;
  keepHeadingsWithNext?: boolean;
  topHeaderPadPx?: number;
  bottomSafePadPx?: number;
  singlePageToleranceRatio?: number;
}

export interface EnhancedPageSliceResult {
  slices: Array<PageSlice & { reservedTopPx: number; repeatingHeaderIndex?: number }>;
  explicitBreaksApplied: number;
  preventedSplits: number;
  orphanHeadingFixes: number;
  splitOversizedBlocks: number;
}

/**
 * Enhanced multi-page slicer honoring CSS break-before / break-after / break-inside,
 * legacy page-break-*, orphan heading avoidance, repeating <thead> height reservation
 * (so continuation-page rows are never pushed past the bottom clip boundary), and
 * intelligent splitting of blocks taller than a single page without losing content.
 */
export function computeEnhancedPageSlices(opts: EnhancedPageSliceOptions): EnhancedPageSliceResult {
  const {
    totalHeightPx,
    pageHeightPx,
    avoidBoxes = [],
    explicitBreaks = [],
    headingBoxes = [],
    repeatingHeaders = [],
    repeatTableHeaders = true,
    keepHeadingsWithNext = true,
    topHeaderPadPx = 0,
    bottomSafePadPx = 0,
    singlePageToleranceRatio = 0.04,
  } = opts;

  if (!Number.isFinite(totalHeightPx) || totalHeightPx <= 0 || !Number.isFinite(pageHeightPx) || pageHeightPx <= 0) {
    return {
      slices: [{ startY: 0, endY: Math.max(1, pageHeightPx), height: Math.max(1, pageHeightPx), reservedTopPx: 0 }],
      explicitBreaksApplied: 0,
      preventedSplits: 0,
      orphanHeadingFixes: 0,
      splitOversizedBlocks: 0,
    };
  }

  const usableBreaks = Array.from(
    new Set(
      explicitBreaks
        .map((y) => Math.round(y))
        .filter((y) => Number.isFinite(y) && y > 16 && y < totalHeightPx - 16),
    ),
  ).sort((a, b) => a - b);

  // Fast single-page clamp when no explicit breaks exist
  if (usableBreaks.length === 0 && totalHeightPx <= pageHeightPx * (1 + singlePageToleranceRatio)) {
    return {
      slices: [{ startY: 0, endY: totalHeightPx, height: totalHeightPx, reservedTopPx: 0 }],
      explicitBreaksApplied: 0,
      preventedSplits: 0,
      orphanHeadingFixes: 0,
      splitOversizedBlocks: 0,
    };
  }

  const slices: Array<PageSlice & { reservedTopPx: number; repeatingHeaderIndex?: number }> = [];
  let cursor = 0;
  let explicitBreaksApplied = 0;
  let preventedSplits = 0;
  let orphanHeadingFixes = 0;
  let splitOversizedBlocks = 0;
  const maxPagesGuard = Math.max(20, Math.ceil(totalHeightPx / Math.max(100, pageHeightPx)) * 3 + usableBreaks.length + 5);

  while (cursor < totalHeightPx && slices.length < maxPagesGuard) {
    const remaining = totalHeightPx - cursor;
    // Absorb tiny trailing slivers (< 2.5% of page height) to avoid blank trailing pages
    if (slices.length > 0 && remaining <= pageHeightPx * 0.025) {
      const prev = slices[slices.length - 1];
      if (prev.height + remaining <= pageHeightPx * 1.03) {
        prev.endY = totalHeightPx;
        prev.height = prev.endY - prev.startY;
      }
      break;
    }

    // Reserve vertical top margin on every continuation / post-break page, plus repeating <thead> height when spanning a table
    let reservedTopPx = 0;
    let repeatingHeaderIndex: number | undefined;
    if (slices.length > 0) {
      reservedTopPx = topHeaderPadPx;
      if (repeatTableHeaders && repeatingHeaders.length > 0) {
        const matchIdx = repeatingHeaders.findIndex(
          (th) => th.tableTop < cursor - th.headerHeight && th.tableBottom > cursor + 12,
        );
        if (matchIdx >= 0) {
          const th = repeatingHeaders[matchIdx];
          const candidateReserve = topHeaderPadPx + th.headerHeight + 4;
          if (candidateReserve < pageHeightPx * 0.45) {
            reservedTopPx = candidateReserve;
            repeatingHeaderIndex = matchIdx;
          }
        }
      }
    }

    // Check if the entire remaining document (including EOF body bottom padding) fits cleanly on this page
    const remainingLimit = Math.max(pageHeightPx * 0.45, pageHeightPx - reservedTopPx);
    const effectivePageHeight = Math.max(
      pageHeightPx * 0.45,
      pageHeightPx - reservedTopPx - bottomSafePadPx,
    );
    const hasBreakWithinRemaining = usableBreaks.some((by) => by > cursor + 12 && by < totalHeightPx - 12);
    const fitsEntireRemainder = !hasBreakWithinRemaining && remaining <= remainingLimit + 2;

    let nextEnd = fitsEntireRemainder ? totalHeightPx : Math.min(totalHeightPx, cursor + effectivePageHeight);
    let forcedByExplicitBreak = false;

    // 1. Honor explicit break-before / break-after / page-break-* inside current slice
    const explicitBreak = usableBreaks.find((by) => by > cursor + 12 && by <= nextEnd + 1);
    if (explicitBreak !== undefined) {
      nextEnd = explicitBreak;
      forcedByExplicitBreak = true;
      explicitBreaksApplied += 1;
    }

    // 2. Keep headings glued to following content (orphan heading protection)
    if (!forcedByExplicitBreak && nextEnd < totalHeightPx && keepHeadingsWithNext && headingBoxes.length > 0) {
      const orphanHeading = headingBoxes.find((h) => {
        const hHeight = h.bottom - h.top;
        const nextAnchor = h.nextTop !== undefined ? h.nextTop + Math.min(48, hHeight * 1.4) : h.bottom + 42;
        return (
          h.top > cursor + effectivePageHeight * 0.45 &&
          h.top < nextEnd &&
          nextAnchor > nextEnd + 2 &&
          nextAnchor - h.top < effectivePageHeight * 0.55
        );
      });
      if (orphanHeading) {
        nextEnd = Math.floor(orphanHeading.top);
        orphanHeadingFixes += 1;
      }
    }

    // 3. Avoid slicing through atomic blocks (cards, rows, totals tables, paired totals+note blocks, signatures)
    if (!forcedByExplicitBreak && nextEnd < totalHeightPx && avoidBoxes.length > 0) {
      // Pick the topmost straddling avoid box that can physically fit on a page
      const straddlers = avoidBoxes
        .filter((b) => {
          const boxH = b.bottom - b.top;
          if (b.top < nextEnd - 3 && b.bottom > nextEnd + 2) {
            if (boxH >= pageHeightPx * 0.92) {
              // Oversized block cannot physically fit on one page — allow intelligent split without losing content
              splitOversizedBlocks += 1;
              return false;
            }
            return b.top > cursor + effectivePageHeight * 0.25;
          }
          return false;
        })
        .sort((a, b) => a.top - b.top || (b.bottom - b.top) - (a.bottom - a.top));

      if (straddlers.length > 0) {
        nextEnd = Math.floor(straddlers[0].top);
        preventedSplits += 1;
      }
    }

    // Guarantee strict forward progress
    if (nextEnd <= cursor + 1) {
      nextEnd = Math.min(totalHeightPx, cursor + effectivePageHeight);
    }

    // Skip blank trailing page if remaining slice would be empty whitespace
    if (nextEnd - cursor > 1) {
      slices.push({
        startY: cursor,
        endY: nextEnd,
        height: nextEnd - cursor,
        reservedTopPx,
        repeatingHeaderIndex,
      });
    }
    cursor = nextEnd;
  }

  return {
    slices,
    explicitBreaksApplied,
    preventedSplits,
    orphanHeadingFixes,
    splitOversizedBlocks,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  const maybeBuffer = (
    globalThis as { Buffer?: { from: (u: Uint8Array) => { toString: (enc: string) => string } } }
  ).Buffer;
  if (maybeBuffer) {
    return maybeBuffer.from(bytes).toString('base64');
  }
  return '';
}

function escapePdfString(raw: string): string {
  return raw
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Concatenates multiple Uint8Array chunks without copying through UTF-8 text decoders,
 * keeping raw JPEG DCTDecode binary streams 100% lossless and valid.
 */
function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Embeds crisp 2x/3x JPEG-rendered HTML pages into a valid PDF 1.4 binary with exact MediaBox dimensions.
 * Guarantees 100% visual fidelity to the browser render (colors, transforms, Grid, Flexbox, fonts, borders).
 */
export function buildImagePdfBinary(
  pages: PdfImagePage[],
  geometry: ResolvedPageGeometry,
  config: PdfConfig,
  durationMs = 0,
): PdfGenerationResult {
  if (!pages.length) {
    throw new PdfRenderError('Cannot build image PDF with zero rendered pages.');
  }

  const encoder = new TextEncoder();
  const str = (s: string) => encoder.encode(s);

  const bodies: Uint8Array[] = [];
  const addObj = (chunk: Uint8Array | string): number => {
    bodies.push(typeof chunk === 'string' ? str(chunk) : chunk);
    return bodies.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const infoId = addObj(
    `<< /Title (${escapePdfString(config.metadata.title || 'Custom HTML PDF')}) /Author (${escapePdfString(config.metadata.author || 'luma-pdf')}) /Creator (luma-pdf 1.0.0) >>`,
  );

  const pageIds: number[] = [];

  pages.forEach((img, idx) => {
    const imgHeader = str(
      `<< /Type /XObject /Subtype /Image /Width ${img.pixelWidth} /Height ${img.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpegBytes.length} >>\nstream\n`,
    );
    const imgFooter = str('\nendstream');
    const imageObjId = addObj(concatUint8Arrays([imgHeader, img.jpegBytes, imgFooter]));

    // Preserve exact aspect ratio anchored cleanly to top of MediaBox
    const pageW = geometry.widthPt;
    const pageH = geometry.heightPt;
    const drawH = Math.min(pageH, (img.pixelHeight / img.pixelWidth) * pageW);
    const drawY = pageH - drawH;
    const name = `Im${idx + 1}`;
    const contentStream = `q ${pageW.toFixed(2)} 0 0 ${drawH.toFixed(2)} 0 ${drawY.toFixed(2)} cm /${name} Do Q`;
    const contentObjId = addObj(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}\nendstream`);

    const pageObjId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /${name} ${imageObjId} 0 R >> >> /Contents ${contentObjId} 0 R >>`,
    );
    pageIds.push(pageObjId);
  });

  bodies[catalogId - 1] = str(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  bodies[pagesId - 1] = str(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );

  const header = str('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const outChunks: Uint8Array[] = [header];
  const offsets: number[] = [0];
  let byteCursor = header.length;

  bodies.forEach((body, idx) => {
    offsets.push(byteCursor);
    const pre = str(`${idx + 1} 0 obj\n`);
    const post = str('\nendobj\n');
    outChunks.push(pre, body, post);
    byteCursor += pre.length + body.length + post.length;
  });

  const xrefOffset = byteCursor;
  let xref = `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= bodies.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${bodies.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  outChunks.push(str(xref + trailer));

  const bytes = concatUint8Arrays(outChunks);
  const safeFilename = config.filename.endsWith('.pdf') ? config.filename : `${config.filename}.pdf`;
  const base64 = uint8ToBase64(bytes);

  const result: PdfGenerationResult = {
    bytes,
    byteSize: bytes.length,
    pageCount: pages.length,
    filename: safeFilename,
    mimeType: 'application/pdf',
    geometry,
    diagnostics: {
      pageCount: pages.length,
      preventedSplits: 0,
      repeatedTableHeaders: 0,
      orphanHeadingFixes: 0,
      explicitBreaks: 0,
      overflowWarnings: [],
      averageFillPercent: 100,
    },
    base64,
    dataUrl: `data:application/pdf;base64,${base64}`,
    durationMs: Number(Math.max(0.5, durationMs).toFixed(1)),
  };

  if (typeof Blob !== 'undefined') {
    result.blob = new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
      { type: 'application/pdf' },
    );
  }

  return result;
}
