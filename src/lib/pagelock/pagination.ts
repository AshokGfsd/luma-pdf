import { PdfValidationError } from './errors';
import { resolvePageGeometry, round2 } from './geometry';
import type {
  DocumentBlock,
  PaginatedPage,
  PaginationDiagnostics,
  PaginationResult,
  PdfConfig,
  PlacedBlock,
} from './types';

export function interpolateTokens(template: string, pageNumber: number, totalPages: number): string {
  return template
    .replaceAll('{{page}}', String(pageNumber))
    .replaceAll('{{totalPages}}', String(totalPages))
    .replaceAll('{{date}}', '2026-12-30');
}

function estimateTableHeaderHeightMm(): number {
  return 8.5;
}

function estimateTableRowHeightMm(row: { cells: string[] }, baseFontPt: number): number {
  const maxLen = row.cells.reduce((acc, c) => Math.max(acc, c.length), 0);
  const lines = maxLen > 38 ? Math.ceil(maxLen / 38) : 1;
  const lineMm = (baseFontPt * 0.3528) * 1.45;
  return round2(Math.max(8, lines * lineMm + 4.2));
}

function computeAvailableHeightForPage(
  pageNumber: number,
  config: PdfConfig,
  baseContentHeightMm: number,
  scale: number,
): number {
  let effectiveMm = baseContentHeightMm;
  if (config.header.enabled && !config.header.showOnFirstPage && pageNumber === 1) {
    effectiveMm += config.header.heightMm;
  }
  if (config.footer.enabled && !config.footer.showOnFirstPage && pageNumber === 1) {
    effectiveMm += config.footer.heightMm;
  }
  return round2(effectiveMm / scale);
}

/**
 * Smart pagination engine preventing split cards, orphaned headings,
 * and broken tables by automatically repeating table headers on continuation pages.
 */
export function paginateBlocks(blocks: DocumentBlock[], config: PdfConfig): PaginationResult {
  if (!Array.isArray(blocks) || blocks.length === 0) {
    throw new PdfValidationError('Document must contain at least one content block.', {
      blockCount: blocks?.length ?? 0,
    });
  }

  const geometry = resolvePageGeometry(config);
  const scale = geometry.scale;
  const gapMm = 4.5;

  const rawPages: Array<{
    blocks: PlacedBlock[];
    usedMm: number;
    availableMm: number;
    hasHeader: boolean;
    hasFooter: boolean;
  }> = [];

  let currentPageNumber = 1;
  let currentAvailableMm = computeAvailableHeightForPage(
    currentPageNumber,
    config,
    geometry.contentHeightMm,
    scale,
  );
  let currentBlocks: PlacedBlock[] = [];
  let currentY = 0;

  let preventedSplits = 0;
  let repeatedTableHeaders = 0;
  let orphanHeadingFixes = 0;
  let explicitBreaks = 0;
  const overflowWarnings: string[] = [];

  const pushNewPage = () => {
    rawPages.push({
      blocks: currentBlocks,
      usedMm: round2(currentY),
      availableMm: currentAvailableMm,
      hasHeader: config.header.enabled && (config.header.showOnFirstPage || currentPageNumber > 1),
      hasFooter: config.footer.enabled && (config.footer.showOnFirstPage || currentPageNumber > 1),
    });
    currentPageNumber += 1;
    currentAvailableMm = computeAvailableHeightForPage(
      currentPageNumber,
      config,
      geometry.contentHeightMm,
      scale,
    );
    currentBlocks = [];
    currentY = 0;
  };

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];

    // 1. Honor explicit page break
    if (block.breakBefore && currentBlocks.length > 0) {
      explicitBreaks += 1;
      pushNewPage();
    }

    // 2. Smart table splitting with automatic <thead> repetition
    if (block.kind === 'table' && block.rows && block.rows.length > 0 && block.columns) {
      const headerH = estimateTableHeaderHeightMm();
      const titleH = block.title ? 8 : 0;
      const rowHeights = block.rows.map((r) => estimateTableRowHeightMm(r, config.style.baseFontSizePt));
      const fullTableHeight = titleH + headerH + rowHeights.reduce((a, b) => a + b, 0) + 2;

      const remainingOnPage = currentAvailableMm - currentY;

      // If table fits completely on current page, place as one piece
      if (fullTableHeight <= remainingOnPage) {
        currentBlocks.push({ block, yMm: round2(currentY), heightMm: round2(fullTableHeight) });
        currentY += fullTableHeight + gapMm;
        continue;
      }

      // If table fits completely on a fresh page and avoidBreakInside is strict for small tables
      if (
        config.pagination.avoidBreakInside &&
        block.breakInside === 'avoid' &&
        fullTableHeight <= currentAvailableMm &&
        currentBlocks.length > 0
      ) {
        preventedSplits += 1;
        pushNewPage();
        currentBlocks.push({ block, yMm: round2(currentY), heightMm: round2(fullTableHeight) });
        currentY += fullTableHeight + gapMm;
        continue;
      }

      // Otherwise split cleanly across row boundaries and repeat thead
      let rowCursor = 0;
      let partIndex = 0;

      while (rowCursor < block.rows.length) {
        const minFirstSlice = (partIndex === 0 ? titleH : 0) + headerH + rowHeights[rowCursor];
        if (currentBlocks.length > 0 && currentY + minFirstSlice > currentAvailableMm) {
          preventedSplits += 1;
          pushNewPage();
        }

        const chunkRows = [];
        let chunkHeight = (partIndex === 0 ? titleH : 0) + headerH;

        while (rowCursor < block.rows.length) {
          const nextRowH = rowHeights[rowCursor];
          if (chunkRows.length > 0 && currentY + chunkHeight + nextRowH > currentAvailableMm) {
            break;
          }
          chunkRows.push(block.rows[rowCursor]);
          chunkHeight += nextRowH;
          rowCursor += 1;
        }

        const isContinuation = partIndex > 0;
        if (isContinuation && config.pagination.repeatTableHeaders) {
          repeatedTableHeaders += 1;
        }

        const sliceBlock: DocumentBlock = {
          ...block,
          id: isContinuation ? `${block.id}-part-${partIndex + 1}` : block.id,
          title: isContinuation ? `${block.title ?? 'Table'} (cont.)` : block.title,
          rows: chunkRows,
          estimatedHeightMm: round2(chunkHeight + 2),
          isContinuation,
          continuationIndex: partIndex,
          columns: isContinuation && !config.pagination.repeatTableHeaders ? undefined : block.columns,
        };

        currentBlocks.push({
          block: sliceBlock,
          yMm: round2(currentY),
          heightMm: round2(chunkHeight + 2),
        });
        currentY += chunkHeight + 2 + gapMm;
        partIndex += 1;

        if (rowCursor < block.rows.length) {
          pushNewPage();
        }
      }
      continue;
    }

    // 3. Keep heading together with next block (avoid orphaned headings)
    const nextBlock = blocks[i + 1];
    const shouldKeepWithNext =
      config.pagination.keepHeadingsWithNext &&
      (block.kind === 'heading' || block.keepWithNext) &&
      nextBlock !== undefined;

    const effectiveBlockHeight = round2(block.estimatedHeightMm);
    const keepLookaheadHeight = shouldKeepWithNext
      ? Math.min(config.pagination.orphanThresholdMm, nextBlock.estimatedHeightMm) + gapMm
      : 0;

    if (
      currentBlocks.length > 0 &&
      currentY + effectiveBlockHeight + keepLookaheadHeight > currentAvailableMm
    ) {
      if (shouldKeepWithNext && currentY + effectiveBlockHeight <= currentAvailableMm) {
        orphanHeadingFixes += 1;
      } else if (config.pagination.avoidBreakInside) {
        preventedSplits += 1;
      }
      pushNewPage();
    }

    if (effectiveBlockHeight > currentAvailableMm) {
      overflowWarnings.push(
        `Block "${block.title ?? block.id}" (${effectiveBlockHeight} mm) exceeds printable page height (${currentAvailableMm} mm). Consider landscape orientation or a larger page format.`,
      );
    }

    currentBlocks.push({
      block,
      yMm: round2(currentY),
      heightMm: Math.min(effectiveBlockHeight, currentAvailableMm),
    });
    currentY += effectiveBlockHeight + gapMm;
  }

  if (currentBlocks.length > 0 || rawPages.length === 0) {
    pushNewPage();
  }

  const totalPages = rawPages.length;
  const pages: PaginatedPage[] = rawPages.map((p, idx) => {
    const usedClamped = Math.min(p.usedMm, p.availableMm);
    const fillRatio = p.availableMm > 0 ? round2(Math.min(1, usedClamped / p.availableMm)) : 0;
    return {
      pageNumber: idx + 1,
      totalPages,
      blocks: p.blocks,
      usedHeightMm: usedClamped,
      availableHeightMm: p.availableMm,
      fillRatio,
      hasHeader: p.hasHeader,
      hasFooter: p.hasFooter,
    };
  });

  const averageFillPercent = Math.round(
    (pages.reduce((sum, p) => sum + p.fillRatio, 0) / Math.max(1, pages.length)) * 100,
  );

  const diagnostics: PaginationDiagnostics = {
    pageCount: totalPages,
    preventedSplits,
    repeatedTableHeaders,
    orphanHeadingFixes,
    explicitBreaks,
    overflowWarnings,
    averageFillPercent,
  };

  return { geometry, pages, diagnostics };
}
