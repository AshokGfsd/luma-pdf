/**
 * luma-pdf — Zero-Dependency Live DOM-to-Vector Scene Extractor
 *
 * Mounts arbitrary HTML + <style> into an isolated hidden same-origin iframe so the
 * browser computes exact layout (Flexbox, Grid, tables, colspan, absolute positioning,
 * skewX/rotate transforms, colors, borders, text wrapping). Then extracts pure vector
 * primitives + exact Range.getClientRects() selectable text lines and compiles them
 * into a tiny, crisp, selectable vector PDF 1.4 binary via vectorPdfCore.ts.
 *
 * ZERO third-party dependencies.
 */

import { PdfEnvironmentError, PdfRenderError, PdfValidationError } from './errors';
import { PX_PER_MM, resolvePageGeometry } from './geometry';
import type { PdfConfig, PdfGenerationResult, ResolvedPageGeometry } from './types';
import { extractCssBgImageOp, extractImgOp, extractSvgOps } from './mediaExtractor';
import {
  applyTextTransform,
  buildVectorPdfBinary,
  compositeColor,
  computeTransformedQuad,
  dedupeBorderLines,
  parseCssColor,
  parseCssMatrix2d,
  resolvePdfFontKey,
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
    return parseFloat(val) || size / 2;
  };
  return { ox: parseOne(parts[0], w), oy: parseOne(parts[1], h) };
}

/**
 * Walks an iframe's live document and extracts all visible vector shapes,
 * transformed quads, deduplicated borders, and selectable wrapped text lines.
 */
async function extractVectorScene(doc: Document, pageWidthPx: number, pageHeightPx: number): Promise<VectorScene> {
  const win = doc.defaultView;
  if (!win) throw new PdfRenderError('Iframe window unavailable for layout inspection.');

  const ops: VectorOp[] = [];
  const rawBorderLines: VectorBorderLineOp[] = [];
  const avoidBoxes: Array<{ top: number; bottom: number }> = [];
  const repeatingHeaders: RepeatingTableHeader[] = [];
  let zCursor = 1;

  // Map table -> thead ops for repeating header stamping on continuation pages
  const theadGroupMap = new Map<HTMLElement, { top: number; bottom: number; headerTop: number; headerHeight: number; ops: VectorOp[] }>();
  const activeTheadStack: VectorOp[][] = [];

  const recordOp = (op: VectorOp) => {
    ops.push(op);
    if (activeTheadStack.length > 0) {
      activeTheadStack[activeTheadStack.length - 1].push(op);
    }
  };

  const getEffectiveOffsetBox = (el: Element): { x: number; y: number; w: number; h: number } => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };

  const walkElement = async (el: Element, effectiveBg: RgbColor, accumulatedOpacity: number, depth: number) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link' || tag === 'title' || tag === 'head') {
      return;
    }

    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;

    const localOpacity = Math.min(1, Math.max(0, parseFloat(cs.opacity) || 0));
    const totalOpacity = accumulatedOpacity * (Number.isNaN(parseFloat(cs.opacity)) ? 1 : localOpacity);
    if (totalOpacity <= 0.01) return;

    // Inline <svg> logo / icon -> native pure vector PDF paths (or 3x fallback if gradients/filters)
    if (tag === 'svg') {
      const svgOps = await extractSvgOps(el as SVGSVGElement, win, effectiveBg, totalOpacity, () => zCursor++);
      for (const sOp of svgOps) recordOp(sOp);
      return;
    }

    // <img> logo / photo -> crisp 3x JPEG XObject composited over effectiveBg with rounded clipping
    if (tag === 'img') {
      const radii = parseRadii(cs);
      const imgOp = await extractImgOp(el as HTMLImageElement, cs, effectiveBg, zCursor++ + 40, radii);
      if (imgOp) recordOp(imgOp);
      return;
    }

    const htmlEl = el as HTMLElement;
    const isTable = tag === 'table';
    const isThead = tag === 'thead';
    const isTr = tag === 'tr';

    // Track atomic elements that must not be sliced across page breaks
    if (
      isTr ||
      el.classList.contains('pagelock-avoid-break') ||
      cs.breakInside === 'avoid' ||
      cs.pageBreakInside === 'avoid'
    ) {
      const box = el.getBoundingClientRect();
      if (box.height > 4 && box.height < pageHeightPx * 0.92) {
        avoidBoxes.push({ top: box.top, bottom: box.bottom });
      }
    }

    // Track repeating <thead> vector group for multi-page tables
    let pushedThead = false;
    if (isThead && el.parentElement && el.parentElement.tagName.toLowerCase() === 'table') {
      const tableEl = el.parentElement as HTMLElement;
      const tBox = tableEl.getBoundingClientRect();
      const hBox = el.getBoundingClientRect();
      if (hBox.height > 4 && tBox.height > hBox.height * 2) {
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

    const rect = getEffectiveOffsetBox(el);
    const hasSize = rect.w > 0.25 && rect.h > 0.25;
    const rawMatrix = parseCssMatrix2d(cs.transform);

    // Paint background color
    let nextBg = effectiveBg;
    const bgParsed = parseCssColor(cs.backgroundColor);
    if (bgParsed && hasSize) {
      const paintedBg = compositeColor(bgParsed, effectiveBg, totalOpacity);
      nextBg = paintedBg;

      if (rawMatrix) {
        // Compute untransformed local width/height using offsetWidth/offsetHeight so skewX/rotate stay razor sharp
        const lw = htmlEl.offsetWidth || rect.w;
        const lh = htmlEl.offsetHeight || rect.h;
        const cx = rect.x + rect.w / 2;
        const cy = rect.y + rect.h / 2;
        const localLeft = cx - lw / 2;
        const localTop = cy - lh / 2;
        const { ox, oy } = parseTransformOriginPx(cs, lw, lh);
        const quad = computeTransformedQuad(localLeft, localTop, lw, lh, ox, oy, rawMatrix);
        recordOp({
          kind: 'quad',
          z: zCursor++ + depth * 0.001,
          points: quad,
          fill: paintedBg,
        });
      } else {
        let radii = parseRadii(cs);
        // Propagate outer left/right corner radii from first/last <th>/<td> onto <tr> background fill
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

        // Propagate rounded corners for <table> when single-row teal banner has border-radius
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

        recordOp({
          kind: 'rect',
          z: zCursor++ + depth * 0.001,
          x: rect.x,
          y: rect.y,
          w: rect.w,
          h: rect.h,
          fill: paintedBg,
          radii,
        });
      }
    }

    // Paint crisp solid borders (deduped later so collapsed table borders never double up)
    if (hasSize && !rawMatrix) {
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
          z: zCursor++ + 0.005,
          x,
          y,
          w,
          h,
          color: compositeColor(c, effectiveBg, totalOpacity),
        };
        rawBorderLines.push(lineOp);
        if (activeTheadStack.length > 0) {
          activeTheadStack[activeTheadStack.length - 1].push(lineOp);
        }
      };

      emitEdge(bt, cs.borderTopStyle, cs.borderTopColor, rect.x, rect.y, rect.w, bt);
      emitEdge(bb, cs.borderBottomStyle, cs.borderBottomColor, rect.x, rect.y + rect.h - bb, rect.w, bb);
      emitEdge(bl, cs.borderLeftStyle, cs.borderLeftColor, rect.x, rect.y, bl, rect.h);
      emitEdge(br, cs.borderRightStyle, cs.borderRightColor, rect.x + rect.w - br, rect.y, br, rect.h);
    }

    // Paint CSS background-image: url(...) logos if present
    if (hasSize && cs.backgroundImage && cs.backgroundImage.includes('url(')) {
      const bgImgOp = await extractCssBgImageOp(
        cs.backgroundImage,
        el.getBoundingClientRect(),
        cs,
        nextBg,
        zCursor++ + 20,
        parseRadii(cs),
      );
      if (bgImgOp) recordOp(bgImgOp);
    }

    // Walk children (elements & direct text nodes) in exact DOM paint order
    const childNodes = Array.from(el.childNodes);
    for (const node of childNodes) {
      if (node.nodeType === 1) {
        await walkElement(node as Element, nextBg, totalOpacity, depth + 1);
      } else if (node.nodeType === 3) {
        const rawText = node.textContent ?? '';
        if (!rawText.trim()) continue;
        extractTextNodeLines(node as Text, cs, nextBg, totalOpacity, doc, (op) => recordOp(op), () => zCursor++);
      }
    }

    if (pushedThead) {
      activeTheadStack.pop();
    }
  };

  await walkElement(doc.body, WHITE, 1, 0);

  // Add deduplicated border lines cleanly above backgrounds and below/inline with text
  const cleanBorders = dedupeBorderLines(rawBorderLines);
  ops.push(...cleanBorders);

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
  const totalHeight = Math.max(
    doc.documentElement.scrollHeight || 0,
    doc.body.scrollHeight || 0,
    bodyRect.height || 0,
    pageHeightPx,
  );

  return {
    widthPx: pageWidthPx,
    heightPx: Math.ceil(totalHeight),
    ops,
    avoidBoxes,
    repeatingHeaders,
  };
}

/**
 * Splits a text node into exact rendered visual lines using DOM Range.getClientRects(),
 * preserving inline wrapping, text-transform, letter-spacing, font weight, and alignment.
 */
function extractTextNodeLines(
  textNode: Text,
  cs: CSSStyleDeclaration,
  bgColor: RgbColor,
  opacity: number,
  doc: Document,
  emit: (op: VectorOp) => void,
  nextZ: () => number,
) {
  const full = textNode.textContent ?? '';
  const colorRaw = parseCssColor(cs.color) ?? { r: 0.1, g: 0.1, b: 0.15, a: 1 };
  const color = compositeColor(colorRaw, bgColor, opacity);
  const fontSizePx = parseFloat(cs.fontSize) || 12;
  const fontWeight = parseInt(cs.fontWeight, 10) || (cs.fontWeight === 'bold' ? 700 : 400);
  const fontKey = resolvePdfFontKey(cs.fontFamily || 'sans-serif', fontWeight, cs.fontStyle || 'normal');
  const rawLs = cs.letterSpacing === 'normal' ? 0 : parseFloat(cs.letterSpacing) || 0;
  const rawAlign = cs.textAlign || 'left';
  const textAlign: 'left' | 'center' | 'right' =
    rawAlign === 'right' || rawAlign === 'end'
      ? 'right'
      : rawAlign === 'center'
        ? 'center'
        : 'left';

  // Build per-character bounding rects via a single reused Range to group into exact visual lines
  const range = doc.createRange();
  interface LineBucket {
    top: number;
    bottom: number;
    left: number;
    right: number;
    chars: string;
  }
  const lines: LineBucket[] = [];

  for (let i = 0; i < full.length; i++) {
    const ch = full[i];
    if (ch === '\n' || ch === '\r' || ch === '\t') {
      if (lines.length > 0 && !lines[lines.length - 1].chars.endsWith(' ')) {
        lines[lines.length - 1].chars += ' ';
      }
      continue;
    }

    range.setStart(textNode, i);
    range.setEnd(textNode, i + 1);
    const rects = range.getClientRects();
    if (!rects.length) continue;

    const r = rects[0];
    const isSpace = ch === ' ';
    // Ignore collapsed whitespace rects at start/end of lines
    if (r.width <= 0.05 && isSpace) continue;

    const midY = (r.top + r.bottom) / 2;
    const prev = lines[lines.length - 1];
    if (prev && Math.abs(midY - (prev.top + prev.bottom) / 2) < fontSizePx * 0.55) {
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

  for (const line of lines) {
    const normalized = line.chars.replace(/\s+/g, ' ').trim();
    if (!normalized) continue;
    const transformed = applyTextTransform(normalized, cs.textTransform || 'none');
    const lineCenterY = (line.top + line.bottom) / 2;
    // Standard optical baseline offset for Type1 Helvetica/Times/Courier relative to CSS line box
    const baselineY = lineCenterY + fontSizePx * 0.34;
    const boxWidth = Math.max(1, line.right - line.left);

    emit({
      kind: 'text',
      z: nextZ() + 10000, // Keep crisp text above all background fills & borders
      text: transformed,
      x: line.left,
      y: baselineY,
      boxWidth,
      fontSizePx,
      fontKey,
      color,
      letterSpacingPx: rawLs,
      textAlign,
    });
  }
}

/**
 * Renders ANY custom HTML + CSS into a crisp, tiny, 100% selectable VECTOR PDF 1.4 binary
 * using zero external dependencies.
 */
export async function renderHtmlToVectorPdf(
  htmlDoc: string,
  config: PdfConfig,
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

  // Mount isolated hidden same-origin iframe so Tailwind / Dark Studio styles NEVER leak in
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

    // Wait for fonts + <img> logos to finish loading inside the iframe
    await new Promise<void>((resolve) => {
      if ('fonts' in doc && doc.fonts?.ready) {
        doc.fonts.ready.then(() => setTimeout(resolve, 60)).catch(() => setTimeout(resolve, 80));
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

    // Resize iframe to exact document height so getBoundingClientRect reflects full layout
    const fullH = Math.max(doc.documentElement.scrollHeight || 0, doc.body.scrollHeight || 0, pageHeightPx);
    iframe.style.height = `${fullH}px`;

    const scene = await extractVectorScene(doc, pageWidthPx, pageHeightPx);
    const durationMs = performance.now() - startedAt;
    return buildVectorPdfBinary(scene, geometry, config, durationMs);
  } catch (err) {
    if (err instanceof Error && err.name.startsWith('Pdf')) throw err;
    throw new PdfRenderError('Failed to compile HTML into vector PDF.', err);
  } finally {
    iframe.remove();
  }
}
