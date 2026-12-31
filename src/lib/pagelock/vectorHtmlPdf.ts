/**
 * luma-pdf — Zero-Dependency Live DOM-to-Vector Scene Extractor
 *
 * Mounts arbitrary HTML + <style> into an isolated hidden same-origin iframe so the
 * browser computes exact layout (Flexbox, Grid, tables, colspan, absolute & fixed
 * positioning, CSS transforms/rotations, opacity, clipping, colors, borders, wrapping).
 *
 * - Keeps WinAnsi Latin text as 100% selectable vector PDF Type1 text operators.
 * - Routes Tamil, Hindi/Devanagari, math symbols, arrows, currency (₹ etc.), and
 *   full-color emoji through the transparent alpha-masked high-DPI canvas fallback
 *   so every glyph shapes accurately with zero silent blanking.
 * - Captures position: fixed overlays (watermarks, fixed headers/footers) cleanly
 *   relative to a single page box and stamps them on every generated page.
 * - Preserves rotated/transformed watermarks and elements via native PDF Tm/cm
 *   matrices and true PDF 1.4 ExtGState alpha opacity.
 * - Collects break-before / break-after / break-inside / legacy page-break-* rules,
 *   orphan-heading boxes, repeating <thead> groups, and rich rendering diagnostics.
 */

import { PdfEnvironmentError, PdfRenderError, PdfValidationError } from './errors';
import { PX_PER_MM, resolvePageGeometry } from './geometry';
import { extractCssBgImageOp, extractImgOp, extractSvgOps } from './mediaExtractor';
import type {
  MissingGlyphEntry,
  PageMarginBoxRule,
  PdfConfig,
  PdfDiagnosticItem,
  PdfGenerationResult,
  ResolvedPageGeometry,
} from './types';
import {
  analyzeTextUnicode,
  rasterizeUnicodeTextLine,
  recordUnicodeDiagnostics,
} from './unicodeSupport';
import {
  applyTextTransform,
  buildVectorPdfBinary,
  compositeColor,
  computeTransformedQuad,
  dedupeBorderLines,
  parseCssColor,
  parseCssMatrix2d,
  resolvePdfFontKey,
  type ClipRectPx,
  type CornerRadiiPx,
  type RepeatingTableHeader,
  type RgbColor,
  type VectorBorderLineOp,
  type VectorOp,
  type VectorScene,
} from './vectorPdfCore';

const WHITE: RgbColor = { r: 1, g: 1, b: 1, a: 1 };

function parseRadii(cs: CSSStyleDeclaration): CornerRadiiPx {
  return {
    tl: parseFloat(cs.borderTopLeftRadius) || 0,
    tr: parseFloat(cs.borderTopRightRadius) || 0,
    br: parseFloat(cs.borderBottomRightRadius) || 0,
    bl: parseFloat(cs.borderBottomLeftRadius) || 0,
  };
}

function parseTransformOriginPx(cs: CSSStyleDeclaration, w: number, h: number): { ox: number; oy: number } {
  const parts = (cs.transformOrigin || '50% 50%').split(/\s+/);
  const parseOne = (val: string | undefined, size: number) => {
    if (!val) return size / 2;
    if (val.endsWith('%')) return (parseFloat(val) / 100) * size;
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : size / 2;
  };
  return { ox: parseOne(parts[0], w), oy: parseOne(parts[1], h) };
}

function intersectClipRects(a?: ClipRectPx, b?: ClipRectPx): ClipRectPx | undefined {
  if (!a) return b;
  if (!b) return a;
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  return { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) };
}

function isForcedBreakValue(val: string | undefined): boolean {
  if (!val) return false;
  const v = val.toLowerCase();
  return v === 'page' || v === 'always' || v === 'left' || v === 'right' || v === 'recto' || v === 'verso' || v === 'column';
}

function isAvoidBreakValue(val: string | undefined): boolean {
  if (!val) return false;
  const v = val.toLowerCase();
  return v === 'avoid' || v === 'avoid-page' || v === 'avoid-column';
}

interface InheritedTransform {
  matrix: [number, number, number, number, number, number];
  originX: number;
  originY: number;
}

const SUMMARY_KEYWORD_RE =
  /\b(sub\s*total|discount|taxable|tax|gst|vat|grand\s*total|total\s*due|balance\s*due|amount\s*paid|amount\s*due|shipping|total)\b/gi;

function countSummaryKeywords(text: string): number {
  const matches = new Set<string>();
  for (const m of text.matchAll(SUMMARY_KEYWORD_RE)) {
    matches.add(m[1].toLowerCase().replace(/\s+/g, ' '));
  }
  return matches.size;
}

function isForcedBreakEl(el: Element, win: Window): boolean {
  const cs = win.getComputedStyle(el);
  const bb = cs.breakBefore || (cs as CSSStyleDeclaration & { pageBreakBefore?: string }).pageBreakBefore;
  const ba = cs.breakAfter || (cs as CSSStyleDeclaration & { pageBreakAfter?: string }).pageBreakAfter;
  return isForcedBreakValue(bb) || isForcedBreakValue(ba);
}

function hasVisibleBoxDecoration(cs: CSSStyleDeclaration): boolean {
  const bg = parseCssColor(cs.backgroundColor);
  if (bg && bg.a > 0.02) return true;
  const bw =
    (parseFloat(cs.borderTopWidth) || 0) +
    (parseFloat(cs.borderRightWidth) || 0) +
    (parseFloat(cs.borderBottomWidth) || 0) +
    (parseFloat(cs.borderLeftWidth) || 0);
  return bw >= 0.5;
}

/**
 * Walks an iframe's live document and extracts all visible vector shapes,
 * transformed quads/text/watermarks, deduplicated borders, Unicode fallback
 * alpha-masked text runs, page-break cues, and rich diagnostics.
 */
async function extractVectorScene(
  doc: Document,
  pageWidthPx: number,
  pageHeightPx: number,
  geometry: ResolvedPageGeometry,
  webFontsLoaded: string[],
  failedWebFonts: string[],
): Promise<VectorScene> {
  const win = doc.defaultView;
  if (!win) throw new PdfRenderError('Iframe window unavailable for layout inspection.');

  const ops: VectorOp[] = [];
  const fixedOps: VectorOp[] = [];
  const rawBorderLines: VectorBorderLineOp[] = [];
  const fixedRawBorderLines: VectorBorderLineOp[] = [];
  const avoidBoxes: Array<{ top: number; bottom: number }> = [];
  const explicitBreaks: number[] = [];
  const headingBoxes: Array<{ top: number; bottom: number; nextTop?: number }> = [];
  const repeatingHeaders: RepeatingTableHeader[] = [];

  const issues: PdfDiagnosticItem[] = [];
  const unsupportedCssSet = new Set<string>();
  const mediaWarnings: string[] = [];
  const missingGlyphMap = new Map<string, MissingGlyphEntry>();
  const probeCanvas = doc.createElement('canvas');
  let fallbackRasterizedRuns = 0;
  let horizontalOverflowCount = 0;
  let verticalClippingCount = 0;
  let reportedOverflowEls = 0;
  let zCursor = 1;

  // Map table -> thead ops for repeating header stamping on continuation pages
  const theadGroupMap = new Map<
    HTMLElement,
    { top: number; bottom: number; headerTop: number; headerHeight: number; ops: VectorOp[] }
  >();
  const activeTheadStack: VectorOp[][] = [];

  const recordOp = (op: VectorOp, isFixed: boolean) => {
    if (isFixed) {
      fixedOps.push(op);
      return;
    }
    ops.push(op);
    if (activeTheadStack.length > 0) {
      activeTheadStack[activeTheadStack.length - 1].push(op);
    }
  };

  const recordMediaWarning = (message: string, category: 'svg' | 'image' = 'image') => {
    mediaWarnings.push(message);
    issues.push({ severity: 'error', category, message });
  };

  const noteUnsupportedCss = (label: string) => {
    if (!unsupportedCssSet.has(label)) {
      unsupportedCssSet.add(label);
      issues.push({ severity: 'unsupported', category: 'css', message: label });
    }
  };

  // Compute printable right boundary from actual body padding (which honors @page margins)
  const bodyCs = win.getComputedStyle(doc.body);
  const bodyPadL = parseFloat(bodyCs.paddingLeft) || 0;
  const bodyPadR = parseFloat(bodyCs.paddingRight) || 0;
  const printableRightPx = Math.max(120, pageWidthPx - bodyPadR);
  const printableLeftPx = Math.max(0, bodyPadL);

  const collectCssWarnings = (cs: CSSStyleDeclaration) => {
    const backdrop = (cs as CSSStyleDeclaration & { backdropFilter?: string }).backdropFilter;
    if (backdrop && backdrop !== 'none') {
      noteUnsupportedCss('backdrop-filter is not supported by PDF 1.4 vector export.');
    }
    if (cs.mixBlendMode && cs.mixBlendMode !== 'normal') {
      noteUnsupportedCss(`mix-blend-mode: ${cs.mixBlendMode} is composited flat in PDF vector export.`);
    }
    if (cs.position === 'sticky') {
      noteUnsupportedCss('position: sticky is rendered in static flow position.');
    }
    if (cs.clipPath && cs.clipPath !== 'none') {
      noteUnsupportedCss('clip-path is not applied by the vector PDF backend.');
    }
    if (cs.filter && cs.filter.includes('blur')) {
      noteUnsupportedCss('filter: blur() is not supported on non-SVG DOM elements.');
    }
  };

  const getUntransformedBox = (
    el: Element,
    rect: DOMRect,
    rawMatrix: [number, number, number, number, number, number] | null,
  ): { x: number; y: number; w: number; h: number } => {
    if (!rawMatrix) return { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
    const htmlEl = el as HTMLElement;
    const lw = htmlEl.offsetWidth || rect.width;
    const lh = htmlEl.offsetHeight || rect.height;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return { x: cx - lw / 2, y: cy - lh / 2, w: lw, h: lh };
  };

  const walkElement = async (
    el: Element,
    effectiveBg: RgbColor,
    accumulatedOpacity: number,
    depth: number,
    isFixedContext: boolean,
    activeClip: ClipRectPx | undefined,
    activeTransform: InheritedTransform | undefined,
    containerLeftPx: number,
    containerRightPx: number,
  ) => {
    const tag = el.tagName.toLowerCase();
    if (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'meta' ||
      tag === 'link' ||
      tag === 'title' ||
      tag === 'head'
    ) {
      return;
    }

    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;

    collectCssWarnings(cs);

    const parsedOpacity = parseFloat(cs.opacity);
    const localOpacity = Number.isNaN(parsedOpacity) ? 1 : Math.min(1, Math.max(0, parsedOpacity));
    const totalOpacity = accumulatedOpacity * localOpacity;
    if (totalOpacity <= 0.008) return;

    const isFixedSelf = !isFixedContext && cs.position === 'fixed';
    const nextIsFixed = isFixedContext || isFixedSelf;

    // Detect explicit CSS transform on this element (e.g. rotated watermark, skewX banner)
    const rawMatrix = parseCssMatrix2d(cs.transform);
    const rect = el.getBoundingClientRect();

    // If this element starts a position: fixed overlay (e.g., watermark), measure inside pageHeightPx viewport!
    let fixedRestoreStyle: string | null = null;
    if (isFixedSelf && el.parentElement === doc.body) {
      // Nothing to mutate if iframe already laid out; normalize top relative to single pageHeightPx if stretched
      fixedRestoreStyle = null;
    }
    void fixedRestoreStyle;

    // Track explicit page breaks (modern break-* and legacy page-break-*)
    if (!nextIsFixed && el !== doc.body) {
      const breakBeforeVal = cs.breakBefore || (cs as CSSStyleDeclaration & { pageBreakBefore?: string }).pageBreakBefore;
      const breakAfterVal = cs.breakAfter || (cs as CSSStyleDeclaration & { pageBreakAfter?: string }).pageBreakAfter;
      if (isForcedBreakValue(breakBeforeVal)) {
        explicitBreaks.push(Math.round(rect.top));
      }
      if (isForcedBreakValue(breakAfterVal)) {
        explicitBreaks.push(Math.round(rect.bottom));
      }
    }

    // Track heading boxes for orphan protection (h1..h6 or break-after: avoid)
    const isHeading = /^h[1-6]$/.test(tag);
    if (!nextIsFixed && (isHeading || isAvoidBreakValue(cs.breakAfter))) {
      const nextEl = el.nextElementSibling;
      const nextTop = nextEl ? nextEl.getBoundingClientRect().top : undefined;
      if (rect.height > 4 && rect.height < pageHeightPx * 0.4) {
        headingBoxes.push({ top: rect.top, bottom: rect.bottom, nextTop });
      }
    }

    // Handle rotated/transformed element: temporarily remove inline transform ONLY for exact DOM
    // layout measurement of child text/SVG/borders, then restore immediately in finally!
    let ownTransform: InheritedTransform | undefined = activeTransform;
    let savedInlineTransform: string | null = null;
    let localBox = getUntransformedBox(el, rect, rawMatrix);
    if (rawMatrix) {
      const htmlEl = el as HTMLElement;
      const inlinePrev = htmlEl.style.transform;
      const isDirectInline = Boolean(inlinePrev && inlinePrev !== 'none');
      // Capture untransformed origin box from current center + offsetWidth/offsetHeight
      const { ox, oy } = parseTransformOriginPx(cs, localBox.w, localBox.h);
      ownTransform = {
        matrix: rawMatrix,
        originX: localBox.x + ox,
        originY: localBox.y + oy,
      };
      // Temporarily suspend transform to extract crisp untransformed child Range rects & SVG geometry
      savedInlineTransform = isDirectInline ? inlinePrev : '';
      htmlEl.style.setProperty('transform', 'none', 'important');
      const unRect = el.getBoundingClientRect();
      if (unRect.width > 0.25 && unRect.height > 0.25) {
        localBox = { x: unRect.left, y: unRect.top, w: unRect.width, h: unRect.height };
        const origin2 = parseTransformOriginPx(cs, localBox.w, localBox.h);
        let adjustedMatrix: [number, number, number, number, number, number] = [...rawMatrix];
        const originX = localBox.x + origin2.ox;
        const originY = localBox.y + origin2.oy;

        // Clamp transformed elements (e.g. rotated watermarks or SVG watermarks) within printable/page
        // bounds across all page sizes (A4, A5, Letter, etc.) without distorting rotation or opacity.
        const rotPts = computeTransformedQuad(
          localBox.x,
          localBox.y,
          localBox.w,
          localBox.h,
          origin2.ox,
          origin2.oy,
          adjustedMatrix,
        );
        const rotMinX = Math.min(...rotPts.map((p) => p.x));
        const rotMaxX = Math.max(...rotPts.map((p) => p.x));
        const rotMinY = Math.min(...rotPts.map((p) => p.y));
        const rotMaxY = Math.max(...rotPts.map((p) => p.y));
        const rotW = Math.max(1, rotMaxX - rotMinX);
        const rotH = Math.max(1, rotMaxY - rotMinY);
        const isWatermarkLike =
          el.classList.contains('watermark') ||
          /watermark/i.test(el.id || '') ||
          (nextIsFixed && (el.textContent || '').trim().length <= 48 && localOpacity < 0.8);
        const targetLeft = isWatermarkLike || nextIsFixed ? Math.max(12, Math.min(printableLeftPx, 24)) : printableLeftPx;
        const targetRight = isWatermarkLike || nextIsFixed ? Math.min(pageWidthPx - 12, Math.max(printableRightPx, pageWidthPx - 24)) : printableRightPx;
        const availW = Math.max(40, targetRight - targetLeft);
        const horizontalClip = rotMinX < targetLeft - 1 || rotMaxX > targetRight + 1;
        const verticalClipFixed = nextIsFixed && (rotMinY < 12 || rotMaxY > pageHeightPx - 12);

        if (horizontalClip || verticalClipFixed) {
          const sx = rotW > availW ? Math.min(1, (availW - 8) / rotW) : 1;
          const sy = verticalClipFixed && rotH > pageHeightPx - 24 ? Math.min(1, (pageHeightPx - 24) / rotH) : 1;
          const fitScale = Math.max(0.32, Math.min(sx, sy));
          if (fitScale < 0.99) {
            adjustedMatrix = [
              adjustedMatrix[0] * fitScale,
              adjustedMatrix[1] * fitScale,
              adjustedMatrix[2] * fitScale,
              adjustedMatrix[3] * fitScale,
              adjustedMatrix[4],
              adjustedMatrix[5],
            ];
            issues.push({
              severity: 'warning',
              category: isWatermarkLike ? 'watermark' : 'overflow',
              pageNumber: Math.max(1, Math.floor(rect.top / pageHeightPx) + 1),
              message: `Transformed <${tag}> scaled to ${Math.round(fitScale * 100)}% to stay within page boundaries.`,
            });
          } else {
            // Fits in width/height — nudge horizontally so rotated corners never clip on either edge
            const postPts = computeTransformedQuad(
              localBox.x,
              localBox.y,
              localBox.w,
              localBox.h,
              origin2.ox,
              origin2.oy,
              adjustedMatrix,
            );
            const pMinX = Math.min(...postPts.map((p) => p.x));
            const pMaxX = Math.max(...postPts.map((p) => p.x));
            let shiftX = 0;
            if (pMinX < targetLeft) shiftX = targetLeft - pMinX;
            else if (pMaxX > targetRight) shiftX = targetRight - pMaxX;
            if (Math.abs(shiftX) > 1) {
              adjustedMatrix[4] += shiftX;
            }
          }
          // For fixed vertical overshoot that still fits inside page height, nudge vertically inside page bounds
          if (verticalClipFixed) {
            const postPtsY = computeTransformedQuad(
              localBox.x,
              localBox.y,
              localBox.w,
              localBox.h,
              origin2.ox,
              origin2.oy,
              adjustedMatrix,
            );
            const pMinY = Math.min(...postPtsY.map((p) => p.y));
            const pMaxY = Math.max(...postPtsY.map((p) => p.y));
            let shiftY = 0;
            if (pMinY < 12) shiftY = 12 - pMinY;
            else if (pMaxY > pageHeightPx - 12) shiftY = pageHeightPx - 12 - pMaxY;
            if (Math.abs(shiftY) > 1) {
              adjustedMatrix[5] += shiftY;
            }
          }
        }

        ownTransform = {
          matrix: adjustedMatrix,
          originX,
          originY,
        };
      }
    }

    try {
      // Check horizontal overflow / clipping against page boundaries (non-rotated flow elements)
      if (!nextIsFixed && !ownTransform && el !== doc.body && rect.width > 1 && reportedOverflowEls < 25) {
        const textSample = (el.textContent || '').trim().slice(0, 36);
        const overflowsPageEdge = rect.right > pageWidthPx + 1.5;
        const overflowsPrintable = !overflowsPageEdge && rect.right > printableRightPx + 2.5 && tag !== 'div';
        if (overflowsPageEdge) {
          // Only report leaf-most offenders (don't flood with every ancestor)
          const hasWiderChild = Array.from(el.children).some((c) => c.getBoundingClientRect().right > pageWidthPx + 1.5);
          if (!hasWiderChild) {
            horizontalOverflowCount += 1;
            reportedOverflowEls += 1;
            const pageNum = Math.max(1, Math.floor(rect.top / pageHeightPx) + 1);
            issues.push({
              severity: 'error',
              category: 'clipping',
              pageNumber: pageNum,
              message: `<${tag}> extends ${(rect.right - pageWidthPx).toFixed(1)}px past right page edge${textSample ? `: "${textSample}"` : ''}`,
              details: `right=${rect.right.toFixed(1)}px vs pageWidth=${pageWidthPx}px`,
            });
          }
        } else if (overflowsPrintable && el.children.length === 0 && textSample) {
          horizontalOverflowCount += 1;
          reportedOverflowEls += 1;
          const pageNum = Math.max(1, Math.floor(rect.top / pageHeightPx) + 1);
          issues.push({
            severity: 'warning',
            category: 'overflow',
            pageNumber: pageNum,
            message: `<${tag}> extends ${(rect.right - printableRightPx).toFixed(1)}px into page margin: "${textSample}"`,
          });
        }
      }

      // Compute container clipping rect if overflow: hidden / clip
      const hasOverflowClip =
        !ownTransform &&
        (cs.overflowX === 'hidden' ||
          cs.overflowX === 'clip' ||
          cs.overflowY === 'hidden' ||
          cs.overflowY === 'clip');
      const nextClip = hasOverflowClip
        ? intersectClipRects(activeClip, { x: localBox.x, y: localBox.y, w: localBox.w, h: localBox.h })
        : activeClip;

      // Detect vertical clipping where scrollHeight significantly exceeds clipped clientHeight
      if (hasOverflowClip && !nextIsFixed && el !== doc.body) {
        const htmlEl = el as HTMLElement;
        if (htmlEl.scrollHeight > htmlEl.clientHeight + 8 && htmlEl.clientHeight > 4) {
          verticalClippingCount += 1;
          const pageNum = Math.max(1, Math.floor(rect.top / pageHeightPx) + 1);
          issues.push({
            severity: 'error',
            category: 'clipping',
            pageNumber: pageNum,
            message: `<${tag}> clips ${Math.round(htmlEl.scrollHeight - htmlEl.clientHeight)}px of vertical overflow (overflow: hidden).`,
          });
        }
      }

      // Inline <svg> -> native pure vector PDF paths (with clipRect + group opacity + dasharray)
      // or 3x transparent alpha FlateDecode/SMask fallback for <text>/gradients/filters/transforms.
      if (tag === 'svg') {
        const svgOps = await extractSvgOps(el as SVGSVGElement, win, effectiveBg, totalOpacity, () => zCursor++, {
          clipRect: nextClip,
          onWarning: (msg) => recordMediaWarning(msg, 'svg'),
          transform: ownTransform,
          localBox,
        });
        for (const sOp of svgOps) {
          if (nextIsFixed) sOp.z += 5500;
          recordOp(sOp, nextIsFixed);
        }
        return;
      }

      // <img> -> crisp 3x JPEG XObject composited over effectiveBg with rounded clip & transform
      if (tag === 'img') {
        const radii = parseRadii(cs);
        const imgOp = await extractImgOp(el as HTMLImageElement, cs, effectiveBg, zCursor++ + 40, radii, {
          opacity: totalOpacity,
          clipRect: nextClip,
          onWarning: (msg) => recordMediaWarning(msg, 'image'),
          transform: ownTransform,
        });
        if (imgOp) {
          if (nextIsFixed) imgOp.z += 5500;
          recordOp(imgOp, nextIsFixed);
        }
        return;
      }

      const isTable = tag === 'table';
      const isThead = tag === 'thead';
      const isTr = tag === 'tr';

      // Track atomic elements that must not be sliced across page breaks (rows, cards, summaries, signatures, watermarks)
      const breakInsideVal =
        cs.breakInside || (cs as CSSStyleDeclaration & { pageBreakInside?: string }).pageBreakInside;
      const explicitAvoid = el.classList.contains('pagelock-avoid-break') || isAvoidBreakValue(breakInsideVal);
      if (!nextIsFixed && (isTr || explicitAvoid)) {
        const box = el.getBoundingClientRect();
        if (box.height > 4) {
          avoidBoxes.push({ top: box.top, bottom: box.bottom });
        }
      }

      // Auto-protect compact financial/summary tables and pair with immediately following note/payment instructions
      if (!nextIsFixed && isTable) {
        const tBox = el.getBoundingClientRect();
        const rows = Array.from(el.querySelectorAll('tr'));
        const hasThead = Boolean(el.querySelector('thead'));
        const kwCount = countSummaryKeywords(el.textContent || '');
        const isCompactSummaryTable =
          tBox.height > 4 &&
          tBox.height < pageHeightPx * 0.45 &&
          rows.length > 0 &&
          ((!hasThead && rows.length <= 10) || (kwCount >= 2 && rows.length <= 12));

        if (isCompactSummaryTable) {
          avoidBoxes.push({ top: tBox.top, bottom: tBox.bottom });

          // Pair with immediate compact non-heading sibling (e.g. Payment Instructions / remittance note)
          let groupBottom = tBox.bottom;
          const sib1 = el.nextElementSibling;
          if (sib1 && !isForcedBreakEl(sib1, win)) {
            const s1Tag = sib1.tagName.toLowerCase();
            const s1Box = sib1.getBoundingClientRect();
            const s1Gap = s1Box.top - groupBottom;
            const isMajorHeading = s1Tag === 'h1' || s1Tag === 'h2';
            const isDataTable = s1Tag === 'table' && Boolean(sib1.querySelector('thead'));
            if (
              !isMajorHeading &&
              !isDataTable &&
              s1Box.height > 8 &&
              s1Box.height < pageHeightPx * 0.28 &&
              s1Gap >= -4 &&
              s1Gap <= 64 &&
              s1Box.bottom - tBox.top < pageHeightPx * 0.62
            ) {
              groupBottom = Math.max(groupBottom, s1Box.bottom);
              avoidBoxes.push({ top: tBox.top, bottom: groupBottom });

              // Keep compact trailing footer glued to the paired totals + payment instructions block when it fits
              const sib2 = sib1.nextElementSibling;
              if (sib2 && !isForcedBreakEl(sib2, win)) {
                const s2Tag = sib2.tagName.toLowerCase();
                const s2Box = sib2.getBoundingClientRect();
                const s2Gap = s2Box.top - groupBottom;
                const isFooterLike = s2Tag === 'footer' || sib2.classList.contains('footer');
                if (
                  isFooterLike &&
                  s2Box.height > 4 &&
                  s2Box.height < 85 &&
                  s2Gap >= -4 &&
                  s2Gap <= 72 &&
                  s2Box.bottom - tBox.top < pageHeightPx * 0.68
                ) {
                  groupBottom = Math.max(groupBottom, s2Box.bottom);
                  avoidBoxes.push({ top: tBox.top, bottom: groupBottom });
                }
              }
            }
          }
        }
      }

      // Auto-protect compact decorated callouts/cards/notes/signatures/footers and rotated watermarks
      if (!nextIsFixed && !explicitAvoid && !isTable && !isTr && el !== doc.body) {
        const isFooterEl = tag === 'footer' || el.classList.contains('footer');
        const isSignatureRow = el.classList.contains('signature') || el.classList.contains('signatures');
        const isCompactDecoratedBox =
          (tag === 'div' || tag === 'section' || tag === 'aside' || tag === 'article' || tag === 'blockquote' || tag === 'figure' || isFooterEl) &&
          (isFooterEl || isSignatureRow || hasVisibleBoxDecoration(cs)) &&
          rect.height > 12 &&
          rect.height < pageHeightPx * 0.30 &&
          !el.querySelector('table thead');
        const isCompactWatermark = Boolean(ownTransform && rect.height > 12 && rect.height < pageHeightPx * 0.40);
        if (isCompactDecoratedBox || isCompactWatermark) {
          const box = el.getBoundingClientRect();
          avoidBoxes.push({ top: box.top, bottom: box.bottom });
        }
      }

      // Track repeating <thead> vector group for multi-page tables
      let pushedThead = false;
      if (!nextIsFixed && isThead && el.parentElement && el.parentElement.tagName.toLowerCase() === 'table') {
        const tableEl = el.parentElement as HTMLElement;
        const tBox = tableEl.getBoundingClientRect();
        const hBox = el.getBoundingClientRect();
        if (hBox.height > 4 && tBox.height > hBox.height * 1.8) {
          const bucket: VectorOp[] = [];
          activeTheadStack.push(bucket);
          theadGroupMap.set(tableEl, {
            top: tBox.top,
            bottom: tBox.bottom,
            headerTop: hBox.top,
            headerHeight: hBox.height,
            ops: bucket,
          });
          pushedThead = true;
        }
      }

      const hasSize = localBox.w > 0.25 && localBox.h > 0.25;
      const parsedZ = parseInt(cs.zIndex, 10);
      const baseZOffset = nextIsFixed ? (!Number.isNaN(parsedZ) && parsedZ < 0 ? -500 : 6000) : 0;

      // Paint background color (skip redundant pure-white doc.body rect so z-index: -1 watermarks remain visible!)
      let nextBg = effectiveBg;
      const bgParsed = parseCssColor(cs.backgroundColor);
      const isWhiteBodyBg =
        el === doc.body && bgParsed && bgParsed.r > 0.99 && bgParsed.g > 0.99 && bgParsed.b > 0.99;
      if (bgParsed && hasSize && !isWhiteBodyBg) {
        const useExtOpacity = totalOpacity < 0.995 && ownTransform;
        const paintedBg = useExtOpacity ? bgParsed : compositeColor(bgParsed, effectiveBg, totalOpacity);
        if (!useExtOpacity) nextBg = paintedBg;

        if (ownTransform) {
          const quad = computeTransformedQuad(
            localBox.x,
            localBox.y,
            localBox.w,
            localBox.h,
            ownTransform.originX - localBox.x,
            ownTransform.originY - localBox.y,
            ownTransform.matrix,
          );
          recordOp(
            {
              kind: 'quad',
              z: zCursor++ + baseZOffset + depth * 0.001,
              points: quad,
              fill: paintedBg,
              opacity: useExtOpacity ? totalOpacity * bgParsed.a : undefined,
              clipRect: activeClip,
            },
            nextIsFixed,
          );
        } else {
          let radii = parseRadii(cs);
          if (isTr && el.children.length > 0) {
            const firstCellCs = win.getComputedStyle(el.children[0]);
            const lastCellCs = win.getComputedStyle(el.children[el.children.length - 1]);
            radii = {
              tl: Math.max(radii.tl, parseFloat(firstCellCs.borderTopLeftRadius) || 0),
              bl: Math.max(radii.bl, parseFloat(firstCellCs.borderBottomLeftRadius) || 0),
              tr: Math.max(radii.tr, parseFloat(lastCellCs.borderTopRightRadius) || 0),
              br: Math.max(radii.br, parseFloat(lastCellCs.borderBottomRightRadius) || 0),
            };
          }
          if (isTable && el.querySelectorAll('tr').length === 1) {
            const row = el.querySelector('tr');
            if (row && row.children.length > 0) {
              const firstCs = win.getComputedStyle(row.children[0]);
              const lastCs = win.getComputedStyle(row.children[row.children.length - 1]);
              radii = {
                tl: Math.max(radii.tl, parseFloat(firstCs.borderTopLeftRadius) || 0),
                bl: Math.max(radii.bl, parseFloat(firstCs.borderBottomLeftRadius) || 0),
                tr: Math.max(radii.tr, parseFloat(lastCs.borderTopRightRadius) || 0),
                br: Math.max(radii.br, parseFloat(lastCs.borderBottomRightRadius) || 0),
              };
            }
          }

          recordOp(
            {
              kind: 'rect',
              z: zCursor++ + baseZOffset + depth * 0.001,
              x: localBox.x,
              y: localBox.y,
              w: localBox.w,
              h: localBox.h,
              fill: paintedBg,
              radii,
              clipRect: activeClip,
            },
            nextIsFixed,
          );
        }
      }

      // Paint crisp solid/dashed/dotted borders (deduped later)
      if (hasSize && !ownTransform) {
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        const bl = parseFloat(cs.borderLeftWidth) || 0;

        const emitEdge = (
          width: number,
          style: string,
          colorRaw: string,
          x: number,
          y: number,
          w: number,
          h: number,
        ) => {
          if (width < 0.2 || style === 'none' || style === 'hidden') return;
          const c = parseCssColor(colorRaw);
          if (!c) return;
          const lineOp: VectorBorderLineOp = {
            kind: 'line',
            z: zCursor++ + baseZOffset + 0.005,
            x,
            y,
            w,
            h,
            color: compositeColor(c, effectiveBg, totalOpacity),
            dashed: style === 'dashed',
            dotted: style === 'dotted',
            clipRect: activeClip,
          };
          if (nextIsFixed) {
            fixedRawBorderLines.push(lineOp);
          } else {
            rawBorderLines.push(lineOp);
            if (activeTheadStack.length > 0) {
              activeTheadStack[activeTheadStack.length - 1].push(lineOp);
            }
          }
        };

        emitEdge(bt, cs.borderTopStyle, cs.borderTopColor, localBox.x, localBox.y, localBox.w, bt);
        emitEdge(bb, cs.borderBottomStyle, cs.borderBottomColor, localBox.x, localBox.y + localBox.h - bb, localBox.w, bb);
        emitEdge(bl, cs.borderLeftStyle, cs.borderLeftColor, localBox.x, localBox.y, bl, localBox.h);
        emitEdge(br, cs.borderRightStyle, cs.borderRightColor, localBox.x + localBox.w - br, localBox.y, br, localBox.h);
      }

      // Paint CSS background-image: url(...) if present
      if (hasSize && cs.backgroundImage && cs.backgroundImage.includes('url(')) {
        const bgImgOp = await extractCssBgImageOp(
          cs.backgroundImage,
          el.getBoundingClientRect(),
          cs,
          nextBg,
          zCursor++ + baseZOffset + 20,
          parseRadii(cs),
          {
            opacity: totalOpacity,
            clipRect: nextClip,
            onWarning: (msg) => recordMediaWarning(msg, 'image'),
          },
        );
        if (bgImgOp) recordOp(bgImgOp, nextIsFixed);
      }

      // Determine child container horizontal bounds for tighter right-aligned text clamping & overflow checks
      const nextContainerLeft =
        tag === 'td' || tag === 'th' || cs.display === 'block' || cs.display === 'flex' || cs.display === 'grid'
          ? Math.max(printableLeftPx, localBox.x)
          : containerLeftPx;
      const nextContainerRight =
        tag === 'td' || tag === 'th' || cs.display === 'block' || cs.display === 'flex' || cs.display === 'grid'
          ? Math.min(pageWidthPx, localBox.x + localBox.w)
          : containerRightPx;

      // Walk children in exact DOM paint order
      const childNodes = Array.from(el.childNodes);
      for (const node of childNodes) {
        if (node.nodeType === 1) {
          await walkElement(
            node as Element,
            nextBg,
            totalOpacity,
            depth + 1,
            nextIsFixed,
            nextClip,
            ownTransform,
            nextContainerLeft,
            nextContainerRight,
          );
        } else if (node.nodeType === 3) {
          const rawText = node.textContent ?? '';
          if (!rawText.trim()) continue;
          const fallbackRunsAdded = await extractTextNodeLines(
            node as Text,
            cs,
            nextBg,
            totalOpacity,
            doc,
            (op) => recordOp(op, nextIsFixed),
            () => zCursor++ + baseZOffset,
            {
              clipRect: nextClip,
              transform: ownTransform,
              containerLeftPx: nextContainerLeft,
              containerRightPx: nextContainerRight,
              isFixed: nextIsFixed,
              missingGlyphMap,
              probeCanvas,
            },
          );
          fallbackRasterizedRuns += fallbackRunsAdded;
        }
      }

      if (pushedThead) {
        activeTheadStack.pop();
      }
    } finally {
      if (savedInlineTransform !== null) {
        const htmlEl = el as HTMLElement;
        if (savedInlineTransform) {
          htmlEl.style.transform = savedInlineTransform;
        } else {
          htmlEl.style.removeProperty('transform');
        }
      }
    }
  };

  await walkElement(doc.body, WHITE, 1, 0, false, undefined, undefined, printableLeftPx, printableRightPx);

  ops.push(...dedupeBorderLines(rawBorderLines));
  fixedOps.push(...dedupeBorderLines(fixedRawBorderLines));

  for (const [, info] of theadGroupMap.entries()) {
    repeatingHeaders.push({
      tableTop: info.top,
      tableBottom: info.bottom,
      headerTop: info.headerTop,
      headerHeight: info.headerHeight,
      ops: info.ops,
    });
  }

  const bodyRect = doc.body.getBoundingClientRect();
  const bodyPadBForHeight = parseFloat(bodyCs.paddingBottom) || 0;
  let lastFlowBottom = 0;
  for (const child of Array.from(doc.body.children)) {
    const ccs = win.getComputedStyle(child);
    if (ccs.position === 'fixed' || ccs.display === 'none' || ccs.visibility === 'hidden') continue;
    const cb = child.getBoundingClientRect().bottom;
    if (cb > lastFlowBottom) lastFlowBottom = cb;
  }
  const rawTotalHeight = Math.max(
    doc.documentElement.scrollHeight || 0,
    doc.body.scrollHeight || 0,
    bodyRect.height || 0,
    pageHeightPx,
  );
  // Trim empty trailing @page body padding-bottom from scene height (actual bottom margin is enforced by the slicer)
  const totalHeight =
    bodyPadBForHeight > 0 && lastFlowBottom > 0 && lastFlowBottom + 4 < rawTotalHeight
      ? Math.max(pageHeightPx, Math.min(rawTotalHeight, Math.ceil(lastFlowBottom + 2)))
      : rawTotalHeight;

  // Check root horizontal scroll overflow (e.g. wide unbreakable URL or table exceeding page width)
  const docScrollWidth = Math.max(doc.documentElement.scrollWidth || 0, doc.body.scrollWidth || 0);
  if (docScrollWidth > pageWidthPx + 2) {
    horizontalOverflowCount += 1;
    issues.push({
      severity: 'error',
      category: 'overflow',
      message: `Document content width (${Math.ceil(docScrollWidth)}px) exceeds configured page width (${pageWidthPx}px).`,
    });
  }

  // Record missing-glyph & fallback diagnostics cleanly
  const missingGlyphs = Array.from(missingGlyphMap.values());
  const unavailableGlyphs = missingGlyphs.filter((g) => !g.renderedViaFallback);
  const fallbackOnlyGlyphs = missingGlyphs.filter((g) => g.renderedViaFallback);
  const emojiGlyphs = missingGlyphs.filter((g) => g.isEmoji);

  if (unavailableGlyphs.length > 0) {
    issues.push({
      severity: 'error',
      category: 'glyph',
      message: `${unavailableGlyphs.length} unique glyph(s) could not be rendered by installed fonts: ${unavailableGlyphs
        .slice(0, 12)
        .map((g) => `${g.char} (${g.codePoint})`)
        .join(', ')}`,
    });
  }
  if (fallbackOnlyGlyphs.length > 0) {
    const scripts = Array.from(new Set(fallbackOnlyGlyphs.map((g) => g.script))).join(', ');
    issues.push({
      severity: 'warning',
      category: 'font',
      message: `${fallbackRasterizedRuns} multilingual/symbol text run(s) (${scripts}) were rendered with browser Unicode shaping and paired with an invisible selectable PDF Unicode text layer (/Type0 Identity-H + /ToUnicode + /ActualText).`,
      details:
        'Shaped Indic scripts, math, arrows, ₹, and color emoji keep crisp high-DPI visual fidelity while remaining selectable, copy-pasteable, and searchable inside the PDF.',
    });
  }
  if (emojiGlyphs.length > 0) {
    issues.push({
      severity: 'warning',
      category: 'glyph',
      message: `Color emoji (${emojiGlyphs.length} unique) are rendered via high-DPI raster fallback because PDF Type1 fonts cannot embed COLR/CBDT color emoji glyphs.`,
    });
  }
  if (failedWebFonts.length > 0) {
    issues.push({
      severity: 'error',
      category: 'font',
      message: `Failed to load web font(s): ${failedWebFonts.join(', ')}.`,
    });
  }

  // Explicitly document limitations that cannot be verified automatically in zero-dep mode
  issues.push({
    severity: 'undetectable',
    category: 'css',
    message:
      'Visual print-driver differences (external PDF viewer kerning, hardware color profile, and screen-reader tagging) cannot be verified solely inside the PDF binary generator.',
  });

  const bodyPadT = parseFloat(bodyCs.paddingTop) || 0;
  const bodyPadB = parseFloat(bodyCs.paddingBottom) || 0;
  const printableWidthMm = Number(((pageWidthPx - bodyPadL - bodyPadR) / PX_PER_MM).toFixed(1));
  const effectiveMarginsMm = {
    top: Number((bodyPadT / PX_PER_MM).toFixed(1)),
    right: Number((bodyPadR / PX_PER_MM).toFixed(1)),
    bottom: Number((bodyPadB / PX_PER_MM).toFixed(1)),
    left: Number((bodyPadL / PX_PER_MM).toFixed(1)),
  };

  return {
    widthPx: pageWidthPx,
    heightPx: Math.ceil(totalHeight),
    ops,
    fixedOps,
    avoidBoxes,
    explicitBreaks,
    headingBoxes,
    repeatingHeaders,
    diagnostics: {
      issues,
      missingGlyphs,
      fontStatus: {
        embeddedBaseFonts: [],
        fallbackRasterizedRuns,
        webFontsLoaded,
        failedWebFonts,
        backendNote:
          fallbackRasterizedRuns > 0
            ? 'Hybrid output: WinAnsi text is selectable Type1 vector; non-WinAnsi scripts/symbols/emoji use shaped high-DPI rendering plus an invisible selectable Type0 Unicode layer.'
            : 'Pure Type1 WinAnsi vector fonts embedded; zero fallback rasterization required.',
      },
      unsupportedCss: Array.from(unsupportedCssSet),
      mediaWarnings,
      horizontalOverflowCount,
      verticalClippingCount,
      printableWidthMm: Number.isFinite(printableWidthMm) ? printableWidthMm : geometry.contentWidthMm,
      marginsMm: effectiveMarginsMm,
    },
  };
}

/**
 * Splits a text node into exact rendered visual lines using full Unicode code-point iteration
 * (safe for emoji surrogate pairs, Tamil & Hindi vowel clusters). WinAnsi lines emit selectable
 * vector BT ... Tj ET ops; non-WinAnsi lines route through alpha-masked high-DPI canvas fallback.
 */
async function extractTextNodeLines(
  textNode: Text,
  cs: CSSStyleDeclaration,
  bgColor: RgbColor,
  opacity: number,
  doc: Document,
  emit: (op: VectorOp) => void,
  nextZ: () => number,
  ctx: {
    clipRect?: ClipRectPx;
    transform?: InheritedTransform;
    containerLeftPx: number;
    containerRightPx: number;
    isFixed: boolean;
    missingGlyphMap: Map<string, MissingGlyphEntry>;
    probeCanvas: HTMLCanvasElement;
  },
): Promise<number> {
  const full = textNode.textContent ?? '';
  const colorRaw = parseCssColor(cs.color) ?? { r: 0.1, g: 0.1, b: 0.15, a: 1 };
  // For rotated/translucent watermarks, use true PDF ExtGState opacity instead of pre-baking against bg
  const useExtOpacity = opacity < 0.995 && Boolean(ctx.transform || ctx.isFixed);
  const effectiveColor = useExtOpacity ? colorRaw : compositeColor(colorRaw, bgColor, opacity);
  const opAlpha = useExtOpacity ? opacity * colorRaw.a : undefined;

  const fontSizePx = parseFloat(cs.fontSize) || 12;
  const fontWeight = parseInt(cs.fontWeight, 10) || (cs.fontWeight === 'bold' ? 700 : 400);
  const fontStyle = cs.fontStyle || 'normal';
  const fontFamily = cs.fontFamily || 'sans-serif';
  const fontKey = resolvePdfFontKey(fontFamily, fontWeight, fontStyle);
  const rawLs = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
  const rawAlign = cs.textAlign || 'left';
  const textAlign: 'left' | 'center' | 'right' =
    rawAlign === 'right' || rawAlign === 'end'
      ? 'right'
      : rawAlign === 'center'
        ? 'center'
        : 'left';

  const range = doc.createRange();
  interface LineBucket {
    top: number;
    bottom: number;
    left: number;
    right: number;
    chars: string;
  }
  const lines: LineBucket[] = [];

  // Iterate by full Unicode code point so surrogate pairs (emoji) are NEVER split!
  let utf16Offset = 0;
  while (utf16Offset < full.length) {
    const cp = full.codePointAt(utf16Offset)!;
    const step = cp > 0xffff ? 2 : 1;
    const ch = full.slice(utf16Offset, utf16Offset + step);

    if (ch === '\n' || ch === '\r' || ch === '\t') {
      if (lines.length > 0 && !lines[lines.length - 1].chars.endsWith(' ')) {
        lines[lines.length - 1].chars += ' ';
      }
      utf16Offset += step;
      continue;
    }

    range.setStart(textNode, utf16Offset);
    range.setEnd(textNode, utf16Offset + step);
    const rects = range.getClientRects();
    utf16Offset += step;
    if (!rects.length) continue;

    const r = rects[0];
    const isSpace = ch === ' ';
    if (r.width <= 0.05 && isSpace) continue;

    const midY = (r.top + r.bottom) / 2;
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(midY - (prev.top + prev.bottom) / 2) < fontSizePx * 0.65) {
      prev.top = Math.min(prev.top, r.top);
      prev.bottom = Math.max(prev.bottom, r.bottom);
      if (!isSpace) {
        prev.left = Math.min(prev.left, r.left);
        prev.right = Math.max(prev.right, r.right);
      }
      prev.chars += ch;
    } else if (!isSpace) {
      lines.push({
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        chars: ch,
      });
    }
  }

  let fallbackRuns = 0;
  for (const line of lines) {
    const normalized = line.chars.replace(/\s+/g, ' ').trim();
    if (!normalized) continue;
    const transformed = applyTextTransform(normalized, cs.textTransform || 'none');
    const lineCenterY = (line.top + line.bottom) / 2;
    const baselineY = lineCenterY + fontSizePx * 0.34;
    const boxWidth = Math.max(1, line.right - line.left);

    const unicodeInfo = analyzeTextUnicode(transformed);
    if (unicodeInfo.requiresFallback) {
      recordUnicodeDiagnostics(ctx.missingGlyphMap, unicodeInfo, fontFamily, ctx.probeCanvas);
      const colorCss = `rgb(${Math.round(effectiveColor.r * 255)}, ${Math.round(effectiveColor.g * 255)}, ${Math.round(effectiveColor.b * 255)})`;
      const raster = await rasterizeUnicodeTextLine({
        text: transformed,
        x: line.left,
        rightX: line.right,
        baselineY,
        boxWidth,
        textAlign,
        fontSizePx,
        fontWeight,
        fontStyle,
        fontFamily,
        colorCss,
        letterSpacingPx: rawLs,
        hasEmoji: unicodeInfo.hasEmoji,
      });

      if (raster) {
        fallbackRuns += 1;
        emit({
          kind: 'image',
          z: nextZ() + 10000,
          x: raster.drawX,
          y: raster.drawY,
          w: raster.drawW,
          h: raster.drawH,
          rgbFlateBytes: raster.image.rgbFlateBytes,
          alphaFlateBytes: raster.image.alphaFlateBytes,
          pixelWidth: raster.image.pixelWidth,
          pixelHeight: raster.image.pixelHeight,
          opacity: opAlpha,
          clipRect: ctx.clipRect,
          transform: ctx.transform,
          selectableRuns: raster.selectableRuns,
        });
        continue;
      }
    }

    // Pure WinAnsi selectable vector text operator
    emit({
      kind: 'text',
      z: nextZ() + 10000,
      text: transformed,
      x: line.left,
      y: baselineY,
      boxWidth,
      fontSizePx,
      fontKey,
      color: effectiveColor,
      letterSpacingPx: rawLs,
      textAlign,
      opacity: opAlpha,
      clipRect: ctx.clipRect,
      transform: ctx.transform,
      containerLeftPx: ctx.containerLeftPx,
      containerRightPx: ctx.containerRightPx,
    });
  }

  return fallbackRuns;
}

/**
 * Renders ANY custom HTML + CSS into a crisp, standards-compliant VECTOR PDF 1.4 binary
 * using zero external dependencies.
 */
export interface VectorRenderOptions {
  /** Dynamic CSS @page margin boxes (or opt-in Studio chrome) stamped per page with real page/totalPages counters. */
  pageMarginBoxes?: PageMarginBoxRule[];
}

export async function renderHtmlToVectorPdf(
  htmlDoc: string,
  config: PdfConfig,
  options?: VectorRenderOptions,
): Promise<PdfGenerationResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new PdfEnvironmentError('DOM-to-vector PDF rendering requires a browser DOM.');
  }
  if (!htmlDoc.trim()) {
    throw new PdfValidationError('HTML document cannot be empty.');
  }

  const startedAt = performance.now();
  const geometry: ResolvedPageGeometry = resolvePageGeometry(config);
  const pageWidthPx = Math.round(geometry.widthMm * PX_PER_MM);
  const pageHeightPx = Math.round(geometry.heightMm * PX_PER_MM);

  // Mount isolated hidden same-origin iframe so studio styles NEVER leak in
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = `${pageWidthPx}px`;
  iframe.style.height = `${pageHeightPx}px`;
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new PdfEnvironmentError('Could not initialize isolated HTML layout frame.');

    doc.open();
    doc.write(htmlDoc);
    doc.close();

    // Wait for fonts + collect loaded / failed web font status
    const webFontsLoaded: string[] = [];
    const failedWebFonts: string[] = [];
    await new Promise<void>((resolve) => {
      if ('fonts' in doc && doc.fonts?.ready) {
        doc.fonts.ready
          .then(() => {
            doc.fonts.forEach((f) => {
              const name = f.family.replace(/['"]/g, '');
              if (f.status === 'loaded' && !webFontsLoaded.includes(name)) {
                webFontsLoaded.push(name);
              } else if (f.status === 'error' && !failedWebFonts.includes(name)) {
                failedWebFonts.push(name);
              }
            });
            setTimeout(resolve, 60);
          })
          .catch(() => setTimeout(resolve, 80));
      } else {
        setTimeout(resolve, 80);
      }
    });

    const imgs = Array.from(doc.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              const t = setTimeout(resolve, 2500);
              img.addEventListener('load', () => { clearTimeout(t); resolve(); }, { once: true });
              img.addEventListener('error', () => { clearTimeout(t); resolve(); }, { once: true });
            }),
      ),
    );

    // Lock position: fixed overlays/watermarks to their exact single-page viewport px coordinates
    // BEFORE expanding the iframe to full document height (otherwise top: 50% shifts to multi-page middle!).
    const fixedEls = Array.from(doc.querySelectorAll('*')).filter((el) => {
      const s = doc.defaultView?.getComputedStyle(el);
      return s && s.position === 'fixed';
    });
    for (const fEl of fixedEls) {
      const htmlF = fEl as HTMLElement;
      const fcs = doc.defaultView?.getComputedStyle(fEl);
      if (!fcs) continue;
      if (fcs.top && fcs.top !== 'auto') {
        htmlF.style.setProperty('top', fcs.top, 'important');
      }
      if (fcs.left && fcs.left !== 'auto') {
        htmlF.style.setProperty('left', fcs.left, 'important');
      }
      if (fcs.bottom && fcs.bottom !== 'auto') {
        const computedH = parseFloat(fcs.height);
        if (Number.isFinite(computedH) && computedH > 0) {
          htmlF.style.setProperty('height', `${computedH}px`, 'important');
        }
        htmlF.style.setProperty('bottom', 'auto', 'important');
      }
      if (fcs.right && fcs.right !== 'auto') {
        const computedW = parseFloat(fcs.width);
        if (Number.isFinite(computedW) && computedW > 0) {
          htmlF.style.setProperty('width', `${computedW}px`, 'important');
        }
        htmlF.style.setProperty('right', 'auto', 'important');
      }
    }

    // Resize iframe to exact document height so getBoundingClientRect reflects full layout
    const fullH = Math.max(doc.documentElement.scrollHeight || 0, doc.body.scrollHeight || 0, pageHeightPx);
    iframe.style.height = `${fullH}px`;

    const scene = await extractVectorScene(
      doc,
      pageWidthPx,
      pageHeightPx,
      geometry,
      webFontsLoaded,
      failedWebFonts,
    );
    if (options?.pageMarginBoxes && options.pageMarginBoxes.length > 0) {
      scene.pageMarginBoxes = options.pageMarginBoxes;
    }
    const durationMs = performance.now() - startedAt;
    return buildVectorPdfBinary(scene, geometry, config, durationMs);
  } catch (err) {
    if (err instanceof Error && err.name.startsWith('Pdf')) throw err;
    throw new PdfRenderError('Failed to compile HTML into vector PDF.', err);
  } finally {
    iframe.remove();
  }
}
