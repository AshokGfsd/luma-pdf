/**
 * luma-pdf — Zero-Dependency Pure-TypeScript Vector PDF 1.4 Core Engine
 *
 * Converts a normalized vector scene (rectangles with per-corner radii, transformed
 * polygons for skewX/rotate/scale, crisp deduplicated borders, clipped SVG paths,
 * ExtGState alpha opacity, fixed per-page overlays/watermarks, JPEG & FlateDecode
 * RGBA/SMask XObjects, and selectable/rotated vector text runs) into a compact,
 * standards-compliant PDF 1.4 binary with rich rendering diagnostics.
 *
 * Zero external dependencies. Works in Browser and Node.js.
 */

import { PdfRenderError } from './errors';
import { computeEnhancedPageSlices, type PageSlice } from './imagePdfWriter';
import {
  buildCidToGidMapStream,
  buildMinimalBlankTrueTypeFont,
  buildToUnicodeCmap,
  encodePdfUtf16BeHex,
  type SelectableTextRun,
  UnicodeTextRegistry,
} from './unicodePdfFont';
import type {
  FontDiagnostics,
  MissingGlyphEntry,
  PageMarginBoxRule,
  PdfConfig,
  PdfDiagnosticItem,
  PdfGenerationResult,
  ResolvedPageGeometry,
} from './types';

export interface RgbColor {
  r: number; // 0..1
  g: number; // 0..1
  b: number; // 0..1
  a: number; // 0..1
}

export interface CornerRadiiPx {
  tl: number;
  tr: number;
  br: number;
  bl: number;
}

export interface ClipRectPx {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VectorOpBase {
  z: number;
  opacity?: number; // 0..1 PDF ExtGState alpha when < 0.995
  clipRect?: ClipRectPx;
}

export interface VectorRectOp extends VectorOpBase {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  fill: RgbColor;
  radii: CornerRadiiPx;
}

export interface VectorQuadOp extends VectorOpBase {
  kind: 'quad';
  points: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  fill: RgbColor;
}

export interface VectorBorderLineOp extends VectorOpBase {
  kind: 'line';
  x: number;
  y: number;
  w: number;
  h: number;
  color: RgbColor;
  dashed?: boolean;
  dotted?: boolean;
}

export type PdfBaseFontKey = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8';

export interface VectorTextOp extends VectorOpBase {
  kind: 'text';
  text: string;
  x: number; // px left edge of line box (or untransformed anchor X if transformMatrix set)
  y: number; // px baseline Y (or untransformed anchor Y if transformMatrix set)
  boxWidth: number; // px rendered line box width from DOM Range
  fontSizePx: number;
  fontKey: PdfBaseFontKey;
  color: RgbColor;
  letterSpacingPx: number;
  textAlign: 'left' | 'center' | 'right';
  /** Optional 2D CSS matrix [a, b, c, d, e, f] rotating/scaling around (originX, originY) in page-px. */
  transform?: {
    matrix: [number, number, number, number, number, number];
    originX: number;
    originY: number;
  };
  /** Optional container right edge in px for tighter right-aligned / overflow checks. */
  containerRightPx?: number;
  /** Optional container left edge in px for clamping right-aligned runs. */
  containerLeftPx?: number;
}

export type PdfPathCmd =
  | { cmd: 'm'; x: number; y: number }
  | { cmd: 'l'; x: number; y: number }
  | { cmd: 'c'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { cmd: 'h' };

export interface VectorSvgPathOp extends VectorOpBase {
  kind: 'svg-path';
  commands: PdfPathCmd[];
  fill?: RgbColor;
  stroke?: RgbColor;
  strokeWidthPx?: number;
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
  strokeDashArrayPx?: number[];
  evenOdd?: boolean;
}

export interface VectorImageOp extends VectorOpBase {
  kind: 'image';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Opaque DCTDecode JPEG bytes (used for photos/logos without alpha). */
  jpegBytes?: Uint8Array;
  /** Lossless FlateDecode DeviceRGB bytes + DeviceGray /SMask alpha channel (used for Unicode fallback text, emoji, transparent SVGs). */
  rgbFlateBytes?: Uint8Array;
  alphaFlateBytes?: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  radii?: CornerRadiiPx;
  /** Optional rotation/transform around (originX, originY) in page-px. */
  transform?: {
    matrix: [number, number, number, number, number, number];
    originX: number;
    originY: number;
  };
  /** Optional word-level Unicode boxes emitted as an invisible selectable/searchable PDF 1.4 Type0 layer (`3 Tr`). */
  selectableRuns?: SelectableTextRun[];
}

export type VectorOp =
  | VectorRectOp
  | VectorQuadOp
  | VectorBorderLineOp
  | VectorTextOp
  | VectorSvgPathOp
  | VectorImageOp;

export interface RepeatingTableHeader {
  tableTop: number;
  tableBottom: number;
  headerTop: number;
  headerHeight: number;
  ops: VectorOp[];
}

export interface VectorSceneDiagnostics {
  issues: PdfDiagnosticItem[];
  missingGlyphs: MissingGlyphEntry[];
  fontStatus: FontDiagnostics;
  unsupportedCss: string[];
  mediaWarnings: string[];
  horizontalOverflowCount: number;
  verticalClippingCount: number;
  printableWidthMm?: number;
  marginsMm?: { top: number; right: number; bottom: number; left: number };
}

export interface VectorScene {
  widthPx: number;
  heightPx: number;
  ops: VectorOp[];
  /** Elements with position: fixed (watermarks, fixed headers/footers) stamped onto EVERY page. */
  fixedOps?: VectorOp[];
  avoidBoxes: Array<{ top: number; bottom: number }>;
  explicitBreaks?: number[];
  headingBoxes?: Array<{ top: number; bottom: number; nextTop?: number }>;
  repeatingHeaders: RepeatingTableHeader[];
  /** Dynamic CSS @page margin boxes (or opt-in Studio header/footer templates) stamped per page with real pageNumber/totalPages. */
  pageMarginBoxes?: PageMarginBoxRule[];
  diagnostics?: VectorSceneDiagnostics;
}

// ---------------------------------------------------------------------------
// Standard Adobe AFM glyph width tables (units: 1/1000 em) for ASCII 32..126
// ---------------------------------------------------------------------------
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_WIDTHS = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

const BASE_FONT_NAMES: Record<PdfBaseFontKey, string> = {
  F1: 'Helvetica',
  F2: 'Helvetica-Bold',
  F3: 'Helvetica-Oblique',
  F4: 'Helvetica-BoldOblique',
  F5: 'Times-Roman',
  F6: 'Times-Bold',
  F7: 'Courier',
  F8: 'Courier-Bold',
};

export function resolvePdfFontKey(fontFamily: string, fontWeight: number, fontStyle: string): PdfBaseFontKey {
  const family = fontFamily.toLowerCase();
  const isBold = fontWeight >= 600;
  const isItalic = fontStyle === 'italic' || fontStyle === 'oblique';

  if (family.includes('mono') || family.includes('courier') || family.includes('consolas') || family.includes('jetbrains')) {
    return isBold ? 'F8' : 'F7';
  }
  if (family.includes('serif') && !family.includes('sans-serif')) {
    return isBold ? 'F6' : 'F5';
  }
  if (isBold && isItalic) return 'F4';
  if (isBold) return 'F2';
  if (isItalic) return 'F3';
  return 'F1';
}

export function measurePdfTextWidth(
  text: string,
  fontKey: PdfBaseFontKey,
  fontSize: number,
  letterSpacing = 0,
  includeTrailingSpacing = false,
): number {
  if (!text) return 0;
  const isMono = fontKey === 'F7' || fontKey === 'F8';
  const isBold = fontKey === 'F2' || fontKey === 'F4' || fontKey === 'F6' || fontKey === 'F8';
  const table = isBold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;

  let totalEm = 0;
  let charCount = 0;
  for (const ch of text) {
    charCount += 1;
    const code = ch.codePointAt(0) ?? 32;
    if (isMono) {
      totalEm += 600;
    } else if (code >= 32 && code <= 126) {
      totalEm += table[code - 32];
    } else if (code === 0x2014) {
      totalEm += 1000; // em-dash —
    } else if (code === 0x2013) {
      totalEm += 556; // en-dash –
    } else if (code === 0x2022) {
      totalEm += 350; // bullet •
    } else if (code === 0x2026) {
      totalEm += 1000; // ellipsis …
    } else if (code === 0x20ac) {
      totalEm += 556; // euro €
    } else if (code === 0x00a3 || code === 0x00a5) {
      totalEm += 556; // £ ¥
    } else {
      totalEm += 556;
    }
  }

  const gapCount = includeTrailingSpacing ? charCount : Math.max(0, charCount - 1);
  const spacing = gapCount * letterSpacing;
  return (totalEm / 1000) * fontSize + spacing;
}

/**
 * Evaluates a dynamic @page margin-box content template with real page & total-page counters.
 * Never mutates static HTML body text.
 */
export function evaluatePageMarginContent(
  template: string,
  pageNumber: number,
  totalPages: number,
): string {
  return template
    .replace(/\{page\}/gi, String(pageNumber))
    .replace(/\{pages\}|\{totalPages\}/gi, String(totalPages));
}

/**
 * Eliminates phantom font-metric gaps (e.g. `NEX ORA` instead of `NEXORA`) when adjacent
 * inline text spans share a baseline with no whitespace between them (like `NEX<span>ORA</span>`).
 * When a browser renders a bold/display web font wider than PDF Type1 Helvetica-Bold,
 * each span's independent DOM `left` offset pushes the following span right.
 * Chaining touching left-aligned sibling runs via exact PDF advance width (including `Tc`)
 * keeps tracking uniform across all operating systems and PDF viewers.
 */
export function snapAdjacentInlineTextRuns(ops: VectorOp[]): void {
  const textOps = ops.filter(
    (o): o is VectorTextOp =>
      o.kind === 'text' &&
      !o.transform &&
      o.textAlign === 'left' &&
      o.text.length > 0 &&
      o.fontSizePx > 0,
  );
  if (textOps.length < 2) return;

  // Group candidate runs by container + clipRect + approximate baseline row
  const sorted = [...textOps].sort((a, b) => a.y - b.y || a.x - b.x);
  const origLeft = new Map<VectorTextOp, number>();
  const origRight = new Map<VectorTextOp, number>();
  for (const op of sorted) {
    origLeft.set(op, op.x);
    origRight.set(op, op.x + op.boxWidth);
  }
  const sameClip = (a?: ClipRectPx, b?: ClipRectPx) => {
    if (!a && !b) return true;
    if (!a || !b) return false;
    return (
      Math.abs(a.x - b.x) < 1 &&
      Math.abs(a.y - b.y) < 1 &&
      Math.abs(a.w - b.w) < 1 &&
      Math.abs(a.h - b.h) < 1
    );
  };

  for (let i = 0; i < sorted.length; i++) {
    const prev = sorted[i];
    if (!prev.text || prev.text.endsWith(' ')) continue;
    const prevDomRight = origRight.get(prev)!;
    const prevAdvPx = measurePdfTextWidth(
      prev.text,
      prev.fontKey,
      prev.fontSizePx,
      prev.letterSpacingPx,
      true,
    );

    // Search forward on the same line for the immediately touching sibling span
    for (let j = i + 1; j < sorted.length; j++) {
      const cur = sorted[j];
      const tolY = Math.min(prev.fontSizePx, cur.fontSizePx) * 0.25;
      if (Math.abs(cur.y - prev.y) > tolY) {
        if (cur.y > prev.y + Math.max(prev.fontSizePx, cur.fontSizePx)) break;
        continue;
      }
      if (cur.text.startsWith(' ')) continue;
      if (!sameClip(prev.clipRect, cur.clipRect)) continue;
      if (
        prev.containerLeftPx !== undefined &&
        cur.containerLeftPx !== undefined &&
        Math.abs(prev.containerLeftPx - cur.containerLeftPx) > 1
      ) {
        continue;
      }
      if (
        prev.containerRightPx !== undefined &&
        cur.containerRightPx !== undefined &&
        Math.abs(prev.containerRightPx - cur.containerRightPx) > 1
      ) {
        continue;
      }

      const domGap = origLeft.get(cur)! - prevDomRight;
      // Touching inline spans in DOM have gap near 0 (within subpixel/letter-spacing rounding)
      if (domGap >= -2.5 && domGap <= 2.0) {
        const expectedX = prev.x + prevAdvPx;
        const delta = cur.x - expectedX;
        // Snap when metric drift would otherwise introduce a visible gap or collision
        if (Math.abs(delta) > 0.25 && Math.abs(delta) < prev.fontSizePx * 0.9) {
          cur.x = expectedX;
        }
        break;
      }
      if (domGap > 2.0) break;
    }
  }
}

// ---------------------------------------------------------------------------
// Text transform + WinAnsi encoding
// ---------------------------------------------------------------------------
export function applyTextTransform(raw: string, transform: string): string {
  switch (transform) {
    case 'uppercase':
      return raw.toUpperCase();
    case 'lowercase':
      return raw.toLowerCase();
    case 'capitalize':
      return raw.replace(/\b([a-z])/gi, (m) => m.toUpperCase());
    default:
      return raw;
  }
}

const WINANSI_MAP: Record<number, number> = {
  0x20ac: 0x80, // €
  0x201a: 0x82,
  0x0192: 0x83,
  0x201e: 0x84,
  0x2026: 0x85, // …
  0x2020: 0x86,
  0x2021: 0x87,
  0x02c6: 0x88,
  0x2030: 0x89,
  0x0160: 0x8a,
  0x2039: 0x8b,
  0x0152: 0x8c,
  0x2018: 0x91, // ‘
  0x2019: 0x92, // ’
  0x201c: 0x93, // “
  0x201d: 0x94, // ”
  0x2022: 0x95, // •
  0x2013: 0x96, // –
  0x2014: 0x97, // —
  0x02dc: 0x98,
  0x2122: 0x99, // ™
  0x0161: 0x9a,
  0x203a: 0x9b,
  0x0153: 0x9c,
  0x0178: 0x9f,
};

/**
 * Encodes a WinAnsi-compatible string for Type1 PDF text operators.
 * Uses code-point iteration so surrogate pairs never become corrupt double blanks.
 * Note: callers MUST route non-WinAnsi text (Tamil, Hindi, math, arrows, emoji, ₹)
 * through unicodeSupport.ts canvas fallback before reaching this encoder.
 */
export function encodeWinAnsiPdfString(raw: string): string {
  let out = '';
  for (const ch of raw) {
    const code = ch.codePointAt(0) ?? 32;
    if (code === 0x5c) {
      out += '\\\\';
    } else if (code === 0x28) {
      out += '\\(';
    } else if (code === 0x29) {
      out += '\\)';
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (code === 0xa0) {
      out += ' ';
    } else if (WINANSI_MAP[code] !== undefined) {
      out += '\\' + WINANSI_MAP[code].toString(8).padStart(3, '0');
    } else if (code >= 0xa1 && code <= 0xff) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else if (code === 0x20b9) {
      out += 'Rs.'; // Last-resort ASCII fallback when called outside browser DOM fallback
    } else {
      // Visible replacement marker instead of silently swallowing unknown glyphs
      out += '?';
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Color parsing & alpha compositing
// ---------------------------------------------------------------------------
const NAMED_COLORS: Record<string, string> = {
  white: '#ffffff',
  black: '#000000',
  red: '#ff0000',
  green: '#008000',
  blue: '#0000ff',
  gray: '#808080',
  grey: '#808080',
  transparent: 'rgba(0,0,0,0)',
};

export function parseCssColor(raw: string | null | undefined): RgbColor | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (!v || v === 'transparent' || v === 'none') return null;

  const mapped = NAMED_COLORS[v] ?? v;

  if (mapped.startsWith('#')) {
    const hex = mapped.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16) / 255,
        g: parseInt(hex[1] + hex[1], 16) / 255,
        b: parseInt(hex[2] + hex[2], 16) / 255,
        a: 1,
      };
    }
    if (hex.length === 6 || hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16) / 255,
        g: parseInt(hex.slice(2, 4), 16) / 255,
        b: parseInt(hex.slice(4, 6), 16) / 255,
        a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      };
    }
    return null;
  }

  const rgbMatch = mapped.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)/);
  if (rgbMatch) {
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (a <= 0.001) return null;
    return {
      r: Math.min(1, Math.max(0, Number(rgbMatch[1]) / 255)),
      g: Math.min(1, Math.max(0, Number(rgbMatch[2]) / 255)),
      b: Math.min(1, Math.max(0, Number(rgbMatch[3]) / 255)),
      a: Math.min(1, Math.max(0, a)),
    };
  }

  return null;
}

export function compositeColor(fg: RgbColor, bg: RgbColor, extraOpacity = 1): RgbColor {
  const alpha = Math.min(1, Math.max(0, fg.a * extraOpacity));
  return {
    r: fg.r * alpha + bg.r * (1 - alpha),
    g: fg.g * alpha + bg.g * (1 - alpha),
    b: fg.b * alpha + bg.b * (1 - alpha),
    a: 1,
  };
}

// ---------------------------------------------------------------------------
// 2D CSS matrix transform helpers
// ---------------------------------------------------------------------------
export function parseCssMatrix2d(transform: string): [number, number, number, number, number, number] | null {
  if (!transform || transform === 'none') return null;
  const m2 = transform.match(/^matrix\(([^)]+)\)$/);
  if (m2) {
    const parts = m2[1].split(',').map((s) => Number(s.trim()));
    if (parts.length === 6 && parts.every(Number.isFinite)) {
      return [parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]];
    }
  }
  const m3 = transform.match(/^matrix3d\(([^)]+)\)$/);
  if (m3) {
    const p = m3[1].split(',').map((s) => Number(s.trim()));
    if (p.length === 16 && p.every(Number.isFinite)) {
      return [p[0], p[1], p[4], p[5], p[12], p[13]];
    }
  }
  return null;
}

export function computeTransformedQuad(
  boxLeft: number,
  boxTop: number,
  width: number,
  height: number,
  originX: number,
  originY: number,
  matrix: [number, number, number, number, number, number],
): [{ x: number; y: number }, { x: number; y: number }, { x: number; y: number }, { x: number; y: number }] {
  const [a, b, c, d, e, f] = matrix;
  const mapPoint = (lx: number, ly: number) => {
    const dx = lx - originX;
    const dy = ly - originY;
    const tx = a * dx + c * dy + e + originX;
    const ty = b * dx + d * dy + f + originY;
    return { x: boxLeft + tx, y: boxTop + ty };
  };
  return [
    mapPoint(0, 0),
    mapPoint(width, 0),
    mapPoint(width, height),
    mapPoint(0, height),
  ];
}

// ---------------------------------------------------------------------------
// Deduplicate overlapping collapsed table borders
// ---------------------------------------------------------------------------
export function dedupeBorderLines(lines: VectorBorderLineOp[]): VectorBorderLineOp[] {
  const kept: VectorBorderLineOp[] = [];
  for (const line of lines) {
    const isDup = kept.some(
      (k) =>
        Math.abs(k.x - line.x) < 1.2 &&
        Math.abs(k.y - line.y) < 1.2 &&
        Math.abs(k.w - line.w) < 1.5 &&
        Math.abs(k.h - line.h) < 1.5,
    );
    if (!isDup) {
      kept.push(line);
    }
  }
  return kept;
}

// ---------------------------------------------------------------------------
// PDF path / stream helpers
// ---------------------------------------------------------------------------
const KAPPA = 0.55228475;

function n2(v: number): string {
  const s = v.toFixed(2);
  return s === '-0.00' ? '0' : s.replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function rgbStr(c: RgbColor): string {
  return `${n2(c.r)} ${n2(c.g)} ${n2(c.b)}`;
}

function emitRoundedRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  radiiPt: CornerRadiiPx,
  paintOp: 'f' | 'W n' = 'f',
): string {
  const maxR = Math.min(w, h) / 2;
  const tl = Math.min(maxR, Math.max(0, radiiPt.tl));
  const tr = Math.min(maxR, Math.max(0, radiiPt.tr));
  const br = Math.min(maxR, Math.max(0, radiiPt.br));
  const bl = Math.min(maxR, Math.max(0, radiiPt.bl));

  if (tl < 0.1 && tr < 0.1 && br < 0.1 && bl < 0.1) {
    return `${n2(x)} ${n2(y)} ${n2(w)} ${n2(h)} re ${paintOp}`;
  }

  const top = y + h;
  const right = x + w;
  const parts: string[] = [];
  parts.push(`${n2(x + tl)} ${n2(top)} m`);
  parts.push(`${n2(right - tr)} ${n2(top)} l`);
  if (tr > 0.1) {
    parts.push(`${n2(right - tr + tr * KAPPA)} ${n2(top)} ${n2(right)} ${n2(top - tr + tr * KAPPA)} ${n2(right)} ${n2(top - tr)} c`);
  }
  parts.push(`${n2(right)} ${n2(y + br)} l`);
  if (br > 0.1) {
    parts.push(`${n2(right)} ${n2(y + br - br * KAPPA)} ${n2(right - br + br * KAPPA)} ${n2(y)} ${n2(right - br)} ${n2(y)} c`);
  }
  parts.push(`${n2(x + bl)} ${n2(y)} l`);
  if (bl > 0.1) {
    parts.push(`${n2(x + bl - bl * KAPPA)} ${n2(y)} ${n2(x)} ${n2(y + bl - bl * KAPPA)} ${n2(x)} ${n2(y + bl)} c`);
  }
  parts.push(`${n2(x)} ${n2(top - tl)} l`);
  if (tl > 0.1) {
    parts.push(`${n2(x)} ${n2(top - tl + tl * KAPPA)} ${n2(x + tl - tl * KAPPA)} ${n2(top)} ${n2(x + tl)} ${n2(top)} c`);
  }
  parts.push(`h ${paintOp}`);
  return parts.join(' ');
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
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
  return maybeBuffer ? maybeBuffer.from(bytes).toString('base64') : '';
}

function escapePdfMeta(raw: string): string {
  return raw
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function opVerticalBounds(op: VectorOp): { top: number; bottom: number } {
  if (op.kind === 'rect' || op.kind === 'line') {
    return { top: op.y, bottom: op.y + op.h };
  }
  if (op.kind === 'image') {
    if (!op.transform) return { top: op.y, bottom: op.y + op.h };
    const { matrix, originX, originY } = op.transform;
    const pts = computeTransformedQuad(op.x, op.y, op.w, op.h, originX - op.x, originY - op.y, matrix);
    const ys = pts.map((p) => p.y);
    return { top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  if (op.kind === 'quad') {
    const ys = op.points.map((p) => p.y);
    return { top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  if (op.kind === 'svg-path') {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const c of op.commands) {
      if (c.cmd === 'm' || c.cmd === 'l') {
        minY = Math.min(minY, c.y);
        maxY = Math.max(maxY, c.y);
      } else if (c.cmd === 'c') {
        minY = Math.min(minY, c.y1, c.y2, c.y);
        maxY = Math.max(maxY, c.y1, c.y2, c.y);
      }
    }
    return Number.isFinite(minY) ? { top: minY, bottom: maxY } : { top: 0, bottom: 0 };
  }
  if (op.transform) {
    // Compute exact rotated text bounding box instead of huge ±boxWidth overestimate
    const pts = computeTransformedQuad(
      op.x,
      op.y - op.fontSizePx,
      Math.max(1, op.boxWidth),
      Math.max(1, op.fontSizePx * 1.35),
      op.transform.originX - op.x,
      op.transform.originY - (op.y - op.fontSizePx),
      op.transform.matrix,
    );
    const ys = pts.map((p) => p.y);
    return { top: Math.min(...ys), bottom: Math.max(...ys) };
  }
  return { top: op.y - op.fontSizePx, bottom: op.y + op.fontSizePx * 0.35 };
}

function quantizeOpacityKey(alpha: number): string {
  const clamped = Math.min(1, Math.max(0.01, alpha));
  return clamped.toFixed(2);
}

/**
 * Converts a CSS 2D matrix [a,b,c,d,e,f] acting around (originX, originY) in Y-down px
 * into a PDF transformation matrix [A,B,C,D,E,F] acting in Y-up pt.
 */
function buildPdfTransformAroundOrigin(
  matrix: [number, number, number, number, number, number],
  originXPt: number,
  originYPt: number,
  scalePxToPt: number,
): [number, number, number, number, number, number] {
  const [a, b, c, d, e, f] = matrix;
  // Flip Y axis: y_pdf = originYPt - y_rel_pt
  const A = a;
  const B = -b;
  const C = -c;
  const D = d;
  const E = originXPt + e * scalePxToPt - (A * originXPt + C * originYPt);
  const F = originYPt - f * scalePxToPt - (B * originXPt + D * originYPt);
  return [A, B, C, D, E, F];
}

function renderOpsToStream(
  ops: VectorOp[],
  slice: PageSlice,
  scalePxToPt: number,
  pageWPt: number,
  pageHPt: number,
  offsetTopPt: number,
  imageNameMap: Map<VectorImageOp, string>,
  gsNameMap: Map<string, string>,
  pageNumber: number,
  isFixedOverlay: boolean,
  onTextOverflow?: (item: PdfDiagnosticItem) => void,
  unicodeRegistry?: UnicodeTextRegistry,
): string {
  const lines: string[] = [];
  const strictClipNeeded = !isFixedOverlay && offsetTopPt > 0;
  const clipTopY = pageHPt - offsetTopPt;
  const clipH = Math.max(0, slice.height * scalePxToPt + 1);
  const clipBottomY = Math.max(0, clipTopY - clipH);

  let textTopPadPt = 0;
  let textBottomPadPt = 0;
  if (strictClipNeeded) {
    for (const op of ops) {
      if (op.kind !== 'text' || op.transform) continue;
      const bounds = opVerticalBounds(op);
      const midY = (bounds.top + bounds.bottom) / 2;
      if (midY < slice.startY - 0.5 || midY >= slice.endY - 0.5) continue;
      if (bounds.top < slice.startY) {
        textTopPadPt = Math.max(textTopPadPt, Math.min(24, (slice.startY - bounds.top) * scalePxToPt + 1.5));
      }
      if (bounds.bottom > slice.endY) {
        textBottomPadPt = Math.max(textBottomPadPt, Math.min(24, (bounds.bottom - slice.endY) * scalePxToPt + 1.5));
      }
    }
  }
  const needsTextClipToggle = strictClipNeeded && (textTopPadPt > 0 || textBottomPadPt > 0);
  const textClipTopY = Math.min(pageHPt, clipTopY + textTopPadPt);
  const textClipBottomY = Math.max(0, clipBottomY - textBottomPadPt);

  if (strictClipNeeded && !needsTextClipToggle) {
    lines.push(`q 0 ${n2(clipBottomY)} ${n2(pageWPt)} ${n2(clipTopY - clipBottomY)} re W n`);
  } else {
    lines.push(`q 0 0 ${n2(pageWPt)} ${n2(pageHPt)} re W n`);
  }

  let activeClipMode: 'none' | 'strict' | 'text' = 'none';
  let lastFill = '';
  let lastStroke = '';
  const setFill = (c: RgbColor) => {
    const s = rgbStr(c);
    if (s !== lastFill) {
      lines.push(`${s} rg`);
      lastFill = s;
    }
  };
  const setStroke = (c: RgbColor) => {
    const s = rgbStr(c);
    if (s !== lastStroke) {
      lines.push(`${s} RG`);
      lastStroke = s;
    }
  };

  const mapYTop = (yPx: number) =>
    isFixedOverlay
      ? pageHPt - yPx * scalePxToPt
      : pageHPt - offsetTopPt - (yPx - slice.startY) * scalePxToPt;

  const sorted = [...ops].sort((a, b) => a.z - b.z);

  for (const op of sorted) {
    if (!isFixedOverlay) {
      const bounds = opVerticalBounds(op);
      if (op.kind === 'text') {
        const midY = (bounds.top + bounds.bottom) / 2;
        if (midY < slice.startY - 0.5 || midY >= slice.endY - 0.5) continue;
      } else if (op.kind === 'image' && !op.transform && op.h < 120) {
        const midY = (bounds.top + bounds.bottom) / 2;
        if (midY < slice.startY - 0.5 || midY >= slice.endY - 0.5) continue;
      } else {
        // Skip tiny (<1.5px) trailing border/background overlaps belonging to the preceding page
        if (bounds.bottom <= slice.startY + 1.5 || bounds.top >= slice.endY - 0.5) continue;
      }
    }

    if (needsTextClipToggle) {
      const desiredMode: 'strict' | 'text' = op.kind === 'text' && !op.transform ? 'text' : 'strict';
      if (desiredMode !== activeClipMode) {
        if (activeClipMode !== 'none') lines.push('Q');
        if (desiredMode === 'text') {
          lines.push(`q 0 ${n2(textClipBottomY)} ${n2(pageWPt)} ${n2(textClipTopY - textClipBottomY)} re W n`);
        } else {
          lines.push(`q 0 ${n2(clipBottomY)} ${n2(pageWPt)} ${n2(clipTopY - clipBottomY)} re W n`);
        }
        activeClipMode = desiredMode;
        lastFill = '';
        lastStroke = '';
      }
    }

    const opAlpha = op.opacity !== undefined && op.opacity < 0.995 ? op.opacity : 1;
    const gsName = opAlpha < 0.995 ? gsNameMap.get(quantizeOpacityKey(opAlpha)) : undefined;
    const hasClip = Boolean(op.clipRect && op.clipRect.w > 0.5 && op.clipRect.h > 0.5);
    const wrapped = Boolean(gsName || hasClip);

    if (wrapped) {
      lines.push('q');
      if (hasClip && op.clipRect) {
        const cx = op.clipRect.x * scalePxToPt;
        const cw = op.clipRect.w * scalePxToPt;
        const ch = op.clipRect.h * scalePxToPt;
        const cy = mapYTop(op.clipRect.y + op.clipRect.h);
        lines.push(`${n2(cx)} ${n2(cy)} ${n2(cw)} ${n2(ch)} re W n`);
      }
      if (gsName) {
        lines.push(`/${gsName} gs`);
      }
      lastFill = '';
      lastStroke = '';
    }

    if (op.kind === 'rect') {
      if (op.w > 0 && op.h > 0) {
        setFill(op.fill);
        const xPt = op.x * scalePxToPt;
        const wPt = op.w * scalePxToPt;
        const hPt = op.h * scalePxToPt;
        const yPt = mapYTop(op.y + op.h);
        const rPt: CornerRadiiPx = {
          tl: op.radii.tl * scalePxToPt,
          tr: op.radii.tr * scalePxToPt,
          br: op.radii.br * scalePxToPt,
          bl: op.radii.bl * scalePxToPt,
        };
        lines.push(emitRoundedRectPath(xPt, yPt, wPt, hPt, rPt, 'f'));
      }
    } else if (op.kind === 'quad') {
      setFill(op.fill);
      const pts = op.points.map((p) => `${n2(p.x * scalePxToPt)} ${n2(mapYTop(p.y))}`);
      lines.push(`${pts[0]} m ${pts[1]} l ${pts[2]} l ${pts[3]} l h f`);
    } else if (op.kind === 'line') {
      if (op.w > 0 && op.h > 0) {
        if (op.dashed || op.dotted) {
          setStroke(op.color);
          const isHorizontal = op.w >= op.h;
          const lw = Math.max(0.4, (isHorizontal ? op.h : op.w) * scalePxToPt);
          const dash = op.dotted ? `${n2(lw)} ${n2(lw * 2)}` : `${n2(lw * 4)} ${n2(lw * 2.5)}`;
          const x1 = op.x * scalePxToPt;
          const x2 = (op.x + op.w) * scalePxToPt;
          const y1 = mapYTop(op.y + op.h / 2);
          const y2 = isHorizontal ? y1 : mapYTop(op.y + op.h);
          const mx = isHorizontal ? x1 : (x1 + x2) / 2;
          const my = isHorizontal ? y1 : mapYTop(op.y);
          lines.push(`q ${n2(lw)} w [${dash}] 0 d ${n2(mx)} ${n2(my)} m ${n2(isHorizontal ? x2 : mx)} ${n2(y2)} l S Q`);
          lastStroke = '';
        } else {
          setFill(op.color);
          lines.push(`${n2(op.x * scalePxToPt)} ${n2(mapYTop(op.y + op.h))} ${n2(op.w * scalePxToPt)} ${n2(op.h * scalePxToPt)} re f`);
        }
      }
    } else if (op.kind === 'svg-path') {
      if (op.commands.length && (op.fill || op.stroke)) {
        const pathParts: string[] = [];
        for (const c of op.commands) {
          if (c.cmd === 'm') {
            pathParts.push(`${n2(c.x * scalePxToPt)} ${n2(mapYTop(c.y))} m`);
          } else if (c.cmd === 'l') {
            pathParts.push(`${n2(c.x * scalePxToPt)} ${n2(mapYTop(c.y))} l`);
          } else if (c.cmd === 'c') {
            pathParts.push(
              `${n2(c.x1 * scalePxToPt)} ${n2(mapYTop(c.y1))} ${n2(c.x2 * scalePxToPt)} ${n2(mapYTop(c.y2))} ${n2(c.x * scalePxToPt)} ${n2(mapYTop(c.y))} c`,
            );
          } else if (c.cmd === 'h') {
            pathParts.push('h');
          }
        }
        const dashOp =
          op.strokeDashArrayPx && op.strokeDashArrayPx.length > 0
            ? `[${op.strokeDashArrayPx.map((d) => n2(Math.max(0.2, d * scalePxToPt))).join(' ')}] 0 d `
            : '[] 0 d ';
        if (op.fill && op.stroke) {
          setFill(op.fill);
          setStroke(op.stroke);
          const cap = op.strokeLinecap === 'round' ? 1 : op.strokeLinecap === 'square' ? 2 : 0;
          const join = op.strokeLinejoin === 'round' ? 1 : op.strokeLinejoin === 'bevel' ? 2 : 0;
          const lw = Math.max(0.2, (op.strokeWidthPx ?? 1) * scalePxToPt);
          lines.push(`${n2(lw)} w ${cap} J ${join} j ${dashOp}${pathParts.join(' ')} ${op.evenOdd ? 'B*' : 'B'}`);
        } else if (op.fill) {
          setFill(op.fill);
          lines.push(`${pathParts.join(' ')} ${op.evenOdd ? 'f*' : 'f'}`);
        } else if (op.stroke) {
          setStroke(op.stroke);
          const cap = op.strokeLinecap === 'round' ? 1 : op.strokeLinecap === 'square' ? 2 : 0;
          const join = op.strokeLinejoin === 'round' ? 1 : op.strokeLinejoin === 'bevel' ? 2 : 0;
          const lw = Math.max(0.2, (op.strokeWidthPx ?? 1) * scalePxToPt);
          lines.push(`${n2(lw)} w ${cap} J ${join} j ${dashOp}${pathParts.join(' ')} S`);
        }
      }
    } else if (op.kind === 'image') {
      const name = imageNameMap.get(op);
      if (name && op.w > 0 && op.h > 0) {
        const xPt = op.x * scalePxToPt;
        const wPt = op.w * scalePxToPt;
        const hPt = op.h * scalePxToPt;
        const yPt = mapYTop(op.y + op.h);
        const r = op.radii;
        const hasRadiusClip = r && (r.tl > 0.2 || r.tr > 0.2 || r.br > 0.2 || r.bl > 0.2);

        if (op.transform) {
          const originXPt = op.transform.originX * scalePxToPt;
          const originYPt = mapYTop(op.transform.originY);
          const [A, B, C, D, E, F] = buildPdfTransformAroundOrigin(
            op.transform.matrix,
            originXPt,
            originYPt,
            scalePxToPt,
          );
          lines.push(
            `q ${n2(A)} ${n2(B)} ${n2(C)} ${n2(D)} ${n2(E)} ${n2(F)} cm ${n2(wPt)} 0 0 ${n2(hPt)} ${n2(xPt)} ${n2(yPt)} cm /${name} Do Q`,
          );
        } else if (hasRadiusClip && r) {
          lines.push(
            `q ${emitRoundedRectPath(xPt, yPt, wPt, hPt, { tl: r.tl * scalePxToPt, tr: r.tr * scalePxToPt, br: r.br * scalePxToPt, bl: r.bl * scalePxToPt }, 'W n')} ${n2(wPt)} 0 0 ${n2(hPt)} ${n2(xPt)} ${n2(yPt)} cm /${name} Do Q`,
          );
        } else {
          lines.push(`q ${n2(wPt)} 0 0 ${n2(hPt)} ${n2(xPt)} ${n2(yPt)} cm /${name} Do Q`);
        }

        // Invisible selectable/searchable Unicode text layer (ISO 32000-1 `3 Tr` + GlyphlessFont
        // with real 4-point contour bbox at GID 1 via /CIDToGIDMap + /ToUnicode + /ActualText).
        // Matches Tesseract/Acrobat searchable PDF structure for Chrome PDFium, Edge, Acrobat,
        // macOS Preview, and Firefox PDF.js selection highlights.
        if (unicodeRegistry && op.selectableRuns && op.selectableRuns.length > 0) {
          const runs = op.selectableRuns;
          const baseFontSizePt = Math.max(1, runs[0].fontSizePx * scalePxToPt);
          const textLines: string[] = [];
          textLines.push(`BT /FU ${n2(baseFontSizePt)} Tf 3 Tr`);
          for (let ri = 0; ri < runs.length; ri++) {
            const run = runs[ri];
            if (!run.text) continue;
            const { hex, cidCount } = unicodeRegistry.encodeWordToCidHex(run.text);
            if (cidCount === 0) continue;
            const runFontPt = Math.max(1, run.fontSizePx * scalePxToPt);
            const runXPt = run.x * scalePxToPt;
            const runWPt = Math.max(0.5, run.w * scalePxToPt);
            const runBaselinePt = mapYTop(run.baselineY);
            // Every CID in our GlyphlessFont has explicit width 500/1000 = 0.5 em
            const naturalWPt = Math.max(0.1, cidCount * 0.5 * runFontPt);
            const tz = Math.max(10, Math.min(800, (runWPt / naturalWPt) * 100));
            const actualTextHex = encodePdfUtf16BeHex(run.text);
            const tfPart = Math.abs(runFontPt - baseFontSizePt) > 0.05 ? ` /FU ${n2(runFontPt)} Tf` : '';
            textLines.push(
              `/Span << /ActualText ${actualTextHex} >> BDC${tfPart} ${n2(tz)} Tz 1 0 0 1 ${n2(runXPt)} ${n2(runBaselinePt)} Tm ${hex} Tj EMC`,
            );
            // Place explicit U+0020 space CID between adjacent words so copy/paste preserves exact spacing
            if (run.trailingSpace && ri < runs.length - 1) {
              const nextRun = runs[ri + 1];
              const gapPt = Math.max(0.5, (nextRun.x - (run.x + run.w)) * scalePxToPt);
              const spaceTz = Math.max(10, Math.min(800, (gapPt / Math.max(0.1, 0.5 * runFontPt)) * 100));
              textLines.push(
                `${n2(spaceTz)} Tz 1 0 0 1 ${n2(runXPt + runWPt)} ${n2(runBaselinePt)} Tm ${unicodeRegistry.spaceCidHex} Tj`,
              );
            }
          }
          textLines.push('0 Tr 100 Tz ET');
          const overlayStream = textLines.join(' ');
          if (op.transform) {
            const originXPt = op.transform.originX * scalePxToPt;
            const originYPt = mapYTop(op.transform.originY);
            const [A, B, C, D, E, F] = buildPdfTransformAroundOrigin(
              op.transform.matrix,
              originXPt,
              originYPt,
              scalePxToPt,
            );
            lines.push(`q ${n2(A)} ${n2(B)} ${n2(C)} ${n2(D)} ${n2(E)} ${n2(F)} cm ${overlayStream} Q`);
          } else {
            lines.push(overlayStream);
          }
        }
        lastFill = '';
        lastStroke = '';
      }
    } else if (op.kind === 'text') {
      const cleaned = op.text;
      if (cleaned.trim()) {
        setFill(op.color);
        const fontSizePt = op.fontSizePx * scalePxToPt;
        const tcPt = op.letterSpacingPx * scalePxToPt;
        // Measure visual ink width (without trailing Tc) so spaced logos & centered watermarks align accurately
        const pdfInkWidthPt = measurePdfTextWidth(cleaned, op.fontKey, fontSizePt, tcPt, false);
        const boxWPt = Math.max(1, op.boxWidth * scalePxToPt);

        // Lock Helvetica metrics cleanly to DOM Range box so right-aligned & narrow cells never collide or clip,
        // while preserving neutral Tz=100 for letter-spaced display text (e.g. NEX + ORA logo spans)
        // so adjacent inline spans keep identical stroke weight and tracking.
        const isLetterSpaced = Math.abs(tcPt) > 0.2;
        const nearContainerRight =
          op.containerRightPx !== undefined &&
          op.x * scalePxToPt + pdfInkWidthPt > op.containerRightPx * scalePxToPt + 1.5;
        let tz = 100;
        const tzTolerance = isLetterSpaced && !nearContainerRight ? 1.10 : 1.005;
        if (boxWPt > 4 && pdfInkWidthPt > boxWPt * tzTolerance) {
          tz = Math.max(68, (boxWPt / pdfInkWidthPt) * 100);
        }
        const effectiveWPt = pdfInkWidthPt * (tz / 100);

        let xPt = op.x * scalePxToPt;
        if (op.textAlign === 'right') {
          const rightAnchorPt = (op.x + op.boxWidth) * scalePxToPt;
          const clampedRightPt = Math.min(pageWPt - 2, rightAnchorPt);
          xPt = clampedRightPt - effectiveWPt;
          if (op.containerLeftPx !== undefined) {
            xPt = Math.max(op.containerLeftPx * scalePxToPt, xPt);
          }
        } else if (op.textAlign === 'center') {
          // Center optically on ink width (ignoring phantom trailing Tc spacing)
          xPt = (op.x + op.boxWidth / 2) * scalePxToPt - effectiveWPt / 2;
        }

        // Clamp non-rotated text slightly overflowing right edge ONLY for diagnostics (report truthfully)
        if (!op.transform && onTextOverflow) {
          if (xPt + effectiveWPt > pageWPt + 1.5 || xPt < -1.5) {
            onTextOverflow({
              severity: 'error',
              category: 'clipping',
              pageNumber,
              message: `Text extends beyond page boundary: "${cleaned.slice(0, 42)}${cleaned.length > 42 ? '…' : ''}"`,
              details: `Span x=${xPt.toFixed(1)}..${(xPt + effectiveWPt).toFixed(1)} pt vs page width ${pageWPt.toFixed(1)} pt`,
            });
          } else if (op.containerRightPx !== undefined && xPt + effectiveWPt > op.containerRightPx * scalePxToPt + 3) {
            onTextOverflow({
              severity: 'warning',
              category: 'overflow',
              pageNumber,
              message: `Text slightly overflows container width: "${cleaned.slice(0, 42)}${cleaned.length > 42 ? '…' : ''}"`,
            });
          }
        }

        const yPt = mapYTop(op.y);
        const encoded = encodeWinAnsiPdfString(cleaned);
        const tcOp = Math.abs(tcPt) > 0.02 ? ` ${n2(tcPt)} Tc` : '';
        const tzOp = tz < 99.8 ? ` ${n2(tz)} Tz` : '';
        const resetTc = Math.abs(tcPt) > 0.02 ? ' 0 Tc' : '';
        const resetTz = tz < 99.8 ? ' 100 Tz' : '';

        if (op.transform) {
          const originXPt = op.transform.originX * scalePxToPt;
          const originYPt = mapYTop(op.transform.originY);
          const [A, B, C, D, E, F] = buildPdfTransformAroundOrigin(
            op.transform.matrix,
            originXPt,
            originYPt,
            scalePxToPt,
          );
          lines.push(
            `q ${n2(A)} ${n2(B)} ${n2(C)} ${n2(D)} ${n2(E)} ${n2(F)} cm BT /${op.fontKey} ${n2(fontSizePt)} Tf${tcOp}${tzOp} 1 0 0 1 ${n2(xPt)} ${n2(yPt)} Tm (${encoded}) Tj${resetTc}${resetTz} ET Q`,
          );
          lastFill = '';
          lastStroke = '';
        } else {
          lines.push(
            `BT /${op.fontKey} ${n2(fontSizePt)} Tf${tcOp}${tzOp} 1 0 0 1 ${n2(xPt)} ${n2(yPt)} Tm (${encoded}) Tj${resetTc}${resetTz} ET`,
          );
        }
      }
    }

    if (wrapped) {
      lines.push('Q');
      lastFill = '';
      lastStroke = '';
    }
  }

  if (activeClipMode !== 'none') lines.push('Q');
  lines.push('Q');
  return lines.join('\n');
}

/**
 * Compiles a VectorScene into a compact, standards-compliant PDF 1.4 binary.
 * Supports pure vector shapes, inline SVG vector paths, ExtGState alpha opacity,
 * rotated watermarks, fixed per-page overlays, JPEG logos, and lossless FlateDecode
 * RGB + /SMask alpha XObjects for multilingual Unicode text & full-color emoji.
 */
export function buildVectorPdfBinary(
  scene: VectorScene,
  geometry: ResolvedPageGeometry,
  config: PdfConfig,
  durationMs = 0,
): PdfGenerationResult {
  if (!scene.ops.length && !(scene.fixedOps && scene.fixedOps.length)) {
    throw new PdfRenderError('Cannot build vector PDF from an empty scene.');
  }

  const pageWPt = geometry.widthPt;
  const pageHPt = geometry.heightPt;
  const scalePxToPt = pageWPt / Math.max(1, scene.widthPx);
  const pageHeightPx = pageHPt / scalePxToPt;
  const effectiveMarginTopMm = scene.diagnostics?.marginsMm?.top ?? geometry.marginMm.top;
  const effectiveMarginBottomMm = scene.diagnostics?.marginsMm?.bottom ?? geometry.marginMm.bottom;
  const topHeaderPadPx = Math.max(0, effectiveMarginTopMm * (72 / 25.4)) / scalePxToPt;
  const bottomSafePadPx = Math.max(0, effectiveMarginBottomMm * (72 / 25.4)) / scalePxToPt;

  const sliceResult = computeEnhancedPageSlices({
    totalHeightPx: scene.heightPx,
    pageHeightPx,
    avoidBoxes: scene.avoidBoxes,
    explicitBreaks: scene.explicitBreaks,
    headingBoxes: scene.headingBoxes,
    repeatingHeaders: scene.repeatingHeaders.map((th) => ({
      tableTop: th.tableTop,
      tableBottom: th.tableBottom,
      headerHeight: th.headerHeight,
    })),
    repeatTableHeaders: config.pagination.repeatTableHeaders,
    keepHeadingsWithNext: config.pagination.keepHeadingsWithNext,
    topHeaderPadPx,
    bottomSafePadPx,
  });

  const slices = sliceResult.slices;
  const allOpsForRegistration: VectorOp[] = [
    ...scene.ops,
    ...(scene.fixedOps ?? []),
    ...scene.repeatingHeaders.flatMap((th) => th.ops),
  ];

  // Chain touching inline text spans (e.g. NEX<span>ORA</span>) using exact PDF advance widths
  // so font-metric drift between browser display fonts and Type1 Helvetica never creates phantom gaps.
  snapAdjacentInlineTextRuns(scene.ops);
  if (scene.fixedOps && scene.fixedOps.length > 0) {
    snapAdjacentInlineTextRuns(scene.fixedOps);
  }

  const marginBoxes = scene.pageMarginBoxes ?? [];
  const usedFonts = new Set<PdfBaseFontKey>();
  const usedOpacities = new Set<string>();
  for (const op of allOpsForRegistration) {
    if (op.kind === 'text') usedFonts.add(op.fontKey);
    if (op.opacity !== undefined && op.opacity < 0.995) {
      usedOpacities.add(quantizeOpacityKey(op.opacity));
    }
  }
  for (const mb of marginBoxes) {
    usedFonts.add(resolvePdfFontKey(mb.fontFamily || 'sans-serif', mb.fontWeight ?? 400, 'normal'));
  }
  if (usedFonts.size === 0) usedFonts.add('F1');

  const encoder = new TextEncoder();
  const str = (s: string) => encoder.encode(s);

  const objectBodies: Uint8Array[] = [];
  const addObj = (body: Uint8Array | string) => {
    objectBodies.push(typeof body === 'string' ? str(body) : body);
    return objectBodies.length;
  };

  const catalogId = addObj('');
  const pagesId = addObj('');
  const infoId = addObj(
    `<< /Title (${escapePdfMeta(config.metadata.title || 'HTML Vector PDF')}) /Author (${escapePdfMeta(config.metadata.author || 'luma-pdf')}) /Creator (luma-pdf 1.0.0 vector) >>`,
  );

  const fontObjIds = new Map<PdfBaseFontKey, number>();
  for (const key of usedFonts) {
    const id = addObj(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${BASE_FONT_NAMES[key]} /Encoding /WinAnsiEncoding >>`,
    );
    fontObjIds.set(key, id);
  }

  // Register PDF 1.4 ExtGState alpha dictionaries for crisp true opacity (watermarks, overlays)
  const gsNameMap = new Map<string, string>();
  const gsEntries: string[] = [];
  let gsIdx = 1;
  for (const alphaKey of usedOpacities) {
    const name = `GS${gsIdx++}`;
    gsNameMap.set(alphaKey, name);
    const id = addObj(`<< /Type /ExtGState /ca ${alphaKey} /CA ${alphaKey} >>`);
    gsEntries.push(`/${name} ${id} 0 R`);
  }

  // Register unique image XObjects (JPEG DCTDecode or lossless FlateDecode RGB + /SMask alpha)
  const imageNameMap = new Map<VectorImageOp, string>();
  const xObjEntries: string[] = [];
  let imgIdx = 1;
  const collectImageOp = (op: VectorOp) => {
    if (op.kind !== 'image' || imageNameMap.has(op)) return;
    if (op.jpegBytes && op.jpegBytes.length > 0) {
      const name = `Im${imgIdx++}`;
      imageNameMap.set(op, name);
      const hdr = str(
        `<< /Type /XObject /Subtype /Image /Width ${op.pixelWidth} /Height ${op.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${op.jpegBytes.length} >>\nstream\n`,
      );
      const id = addObj(concatBytes([hdr, op.jpegBytes, str('\nendstream')]));
      xObjEntries.push(`/${name} ${id} 0 R`);
    } else if (op.rgbFlateBytes && op.rgbFlateBytes.length > 0) {
      let smaskRef = '';
      if (op.alphaFlateBytes && op.alphaFlateBytes.length > 0) {
        const smaskHdr = str(
          `<< /Type /XObject /Subtype /Image /Width ${op.pixelWidth} /Height ${op.pixelHeight} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${op.alphaFlateBytes.length} >>\nstream\n`,
        );
        const smaskId = addObj(concatBytes([smaskHdr, op.alphaFlateBytes, str('\nendstream')]));
        smaskRef = ` /SMask ${smaskId} 0 R`;
      }
      const name = `Im${imgIdx++}`;
      imageNameMap.set(op, name);
      const hdr = str(
        `<< /Type /XObject /Subtype /Image /Width ${op.pixelWidth} /Height ${op.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode${smaskRef} /Length ${op.rgbFlateBytes.length} >>\nstream\n`,
      );
      const id = addObj(concatBytes([hdr, op.rgbFlateBytes, str('\nendstream')]));
      xObjEntries.push(`/${name} ${id} 0 R`);
    }
  };
  for (const op of allOpsForRegistration) collectImageOp(op);

  // Register unique Unicode code points for invisible selectable/searchable overlays over shaped fallback lines
  let unicodeRegistry: UnicodeTextRegistry | undefined;
  let unicodeFontId: number | undefined;
  for (const op of allOpsForRegistration) {
    if (op.kind === 'image' && op.selectableRuns && op.selectableRuns.length > 0) {
      if (!unicodeRegistry) unicodeRegistry = new UnicodeTextRegistry();
      for (const run of op.selectableRuns) {
        if (run.text) unicodeRegistry.registerText(run.text);
      }
    }
  }
  if (unicodeRegistry) {
    const ttfBytes = buildMinimalBlankTrueTypeFont();
    const ttfHdr = str(`<< /Length ${ttfBytes.length} /Length1 ${ttfBytes.length} >>\nstream\n`);
    const fontFileId = addObj(concatBytes([ttfHdr, ttfBytes, str('\nendstream')]));
    const fontDescId = addObj(
      `<< /Type /FontDescriptor /FontName /LUMAUN+GlyphlessUnicode /Flags 4 /FontBBox [0 -200 500 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 /FontFile2 ${fontFileId} 0 R >>`,
    );
    const maxCid = Math.max(1, unicodeRegistry.maxCid);
    const cidMapBytes = buildCidToGidMapStream(maxCid);
    const cidMapId = addObj(
      concatBytes([str(`<< /Length ${cidMapBytes.length} >>\nstream\n`), cidMapBytes, str('\nendstream')]),
    );
    const cidFontId = addObj(
      `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /LUMAUN+GlyphlessUnicode /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${fontDescId} 0 R /DW 500 /W [1 ${maxCid} 500] /CIDToGIDMap ${cidMapId} 0 R >>`,
    );
    const cmapStr = buildToUnicodeCmap(unicodeRegistry.entries);
    const cmapBytes = str(cmapStr);
    const cmapId = addObj(
      concatBytes([str(`<< /Length ${cmapBytes.length} >>\nstream\n`), cmapBytes, str('\nendstream')]),
    );
    unicodeFontId = addObj(
      `<< /Type /Font /Subtype /Type0 /BaseFont /LUMAUN+GlyphlessUnicode /Encoding /Identity-H /DescendantFonts [${cidFontId} 0 R] /ToUnicode ${cmapId} 0 R >>`,
    );
  }

  const fontDict = [
    ...Array.from(fontObjIds.entries()).map(([k, id]) => `/${k} ${id} 0 R`),
    ...(unicodeFontId !== undefined ? [`/FU ${unicodeFontId} 0 R`] : []),
  ].join(' ');
  const xObjectDict = xObjEntries.length > 0 ? ` /XObject << ${xObjEntries.join(' ')} >>` : '';
  const extGStateDict = gsEntries.length > 0 ? ` /ExtGState << ${gsEntries.join(' ')} >>` : '';

  const pageIds: number[] = [];
  let repeatedHeadersCount = 0;
  const runtimeIssues: PdfDiagnosticItem[] = [];
  const fixedOps = scene.fixedOps ?? [];
  const fixedBgOps = fixedOps.filter((o) => o.z < 5000);
  const fixedFgOps = fixedOps.filter((o) => o.z >= 5000);

  slices.forEach((slice, pageIdx) => {
    const pageNumber = pageIdx + 1;
    const streamParts: string[] = [];

    // 1. Low-z fixed background layers / behind-content watermarks
    if (fixedBgOps.length > 0) {
      streamParts.push(
        renderOpsToStream(
          fixedBgOps,
          slice,
          scalePxToPt,
          pageWPt,
          pageHPt,
          0,
          imageNameMap,
          gsNameMap,
          pageNumber,
          true,
          undefined,
          unicodeRegistry,
        ),
      );
    }

    // 2. Main page content slice (offset down by @page top margin + repeating <thead> height on continuation pages)
    const offsetTopPt = pageIdx > 0 ? slice.reservedTopPx * scalePxToPt : 0;
    streamParts.push(
      renderOpsToStream(
        scene.ops,
        slice,
        scalePxToPt,
        pageWPt,
        pageHPt,
        offsetTopPt,
        imageNameMap,
        gsNameMap,
        pageNumber,
        false,
        (issue) => runtimeIssues.push(issue),
        unicodeRegistry,
      ),
    );

    // 3. Repeating <thead> drawn AFTER main slice so body/table background fills never obscure it
    if (pageIdx > 0 && slice.repeatingHeaderIndex !== undefined) {
      const spanning = scene.repeatingHeaders[slice.repeatingHeaderIndex];
      if (spanning) {
        repeatedHeadersCount += 1;
        const headerSlice: PageSlice = {
          startY: spanning.headerTop,
          endY: spanning.headerTop + spanning.headerHeight,
          height: spanning.headerHeight,
        };
        const topPadPt = topHeaderPadPx * scalePxToPt;
        streamParts.push(
          renderOpsToStream(
            spanning.ops,
            headerSlice,
            scalePxToPt,
            pageWPt,
            pageHPt,
            topPadPt,
            imageNameMap,
            gsNameMap,
            pageNumber,
            false,
            undefined,
            unicodeRegistry,
          ),
        );
      }
    }

    // 4. High-z fixed overlays / foreground watermarks stamped cleanly on every page
    if (fixedFgOps.length > 0) {
      streamParts.push(
        renderOpsToStream(
          fixedFgOps,
          slice,
          scalePxToPt,
          pageWPt,
          pageHPt,
          0,
          imageNameMap,
          gsNameMap,
          pageNumber,
          true,
          undefined,
          unicodeRegistry,
        ),
      );
    }

    // 5. Dynamic CSS @page margin boxes (and opt-in Studio header/footer chrome) with true page / totalPages counters
    if (marginBoxes.length > 0) {
      const totalPages = slices.length;
      const effectiveMarginLeftMm = scene.diagnostics?.marginsMm?.left ?? geometry.marginMm.left;
      const effectiveMarginRightMm = scene.diagnostics?.marginsMm?.right ?? geometry.marginMm.right;
      const mLeftPt = Math.max(12, effectiveMarginLeftMm * (72 / 25.4));
      const mRightPt = Math.max(12, effectiveMarginRightMm * (72 / 25.4));
      const mTopPt = Math.max(0, effectiveMarginTopMm * (72 / 25.4));
      const mBottomPt = Math.max(0, effectiveMarginBottomMm * (72 / 25.4));
      const mbLines: string[] = ['q'];
      let warnedTightTop = false;
      let warnedTightBottom = false;
      let drewTopRule = false;
      let drewBottomRule = false;

      for (const mb of marginBoxes) {
        if (mb.skipFirstPage && pageNumber === 1) continue;
        const text = evaluatePageMarginContent(mb.contentTemplate, pageNumber, totalPages).trim();
        if (!text) continue;

        const isTop = mb.position.startsWith('top-');
        if (isTop && mTopPt < 18 && !warnedTightTop && pageNumber === 1) {
          warnedTightTop = true;
          runtimeIssues.push({
            severity: 'warning',
            category: 'header-footer',
            pageNumber,
            message: '@page top margin box has limited vertical space; consider increasing top margin to at least 12mm.',
          });
        }
        if (!isTop && mBottomPt < 18 && !warnedTightBottom && pageNumber === 1) {
          warnedTightBottom = true;
          runtimeIssues.push({
            severity: 'warning',
            category: 'header-footer',
            pageNumber,
            message: '@page bottom margin box has limited vertical space; consider increasing bottom margin to at least 12mm.',
          });
        }

        const fontKey = resolvePdfFontKey(mb.fontFamily || 'sans-serif', mb.fontWeight ?? 400, 'normal');
        const fontSizePt = Math.max(6, Math.min(18, (mb.fontSizePx ?? 10) * scalePxToPt));
        const color = (mb.color ? parseCssColor(mb.color) : null) ?? { r: 0.44, g: 0.48, b: 0.56, a: 1 };
        const textWPt = measurePdfTextWidth(text, fontKey, fontSizePt, 0, false);

        let xPt = mLeftPt;
        if (mb.position.endsWith('-center')) {
          xPt = pageWPt / 2 - textWPt / 2;
        } else if (mb.position.endsWith('-right')) {
          xPt = pageWPt - mRightPt - textWPt;
        }

        // Center vertically inside the top or bottom @page margin band without touching flow body content
        const baselineY = isTop
          ? pageHPt - Math.max(12, Math.min(mTopPt * 0.58, mTopPt - 10)) - fontSizePt * 0.35
          : Math.max(10, Math.min(mBottomPt * 0.45, mBottomPt - 12)) - fontSizePt * 0.25;

        if (mb.borderRule) {
          if (isTop && !drewTopRule && mTopPt >= 20) {
            drewTopRule = true;
            const ruleY = baselineY - 6;
            mbLines.push(`0.88 0.90 0.94 rg ${n2(mLeftPt)} ${n2(ruleY)} ${n2(pageWPt - mLeftPt - mRightPt)} 0.6 re f`);
          } else if (!isTop && !drewBottomRule && mBottomPt >= 20) {
            drewBottomRule = true;
            const ruleY = baselineY + fontSizePt + 3;
            mbLines.push(`0.88 0.90 0.94 rg ${n2(mLeftPt)} ${n2(ruleY)} ${n2(pageWPt - mLeftPt - mRightPt)} 0.6 re f`);
          }
        }

        mbLines.push(
          `${rgbStr(color)} rg BT /${fontKey} ${n2(fontSizePt)} Tf 1 0 0 1 ${n2(xPt)} ${n2(baselineY)} Tm (${encodeWinAnsiPdfString(text)}) Tj ET`,
        );
      }

      mbLines.push('Q');
      if (mbLines.length > 2) streamParts.push(mbLines.join('\n'));
    }

    const stream = streamParts.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWPt} ${pageHPt}] /Resources << /Font << ${fontDict} >>${xObjectDict}${extGStateDict} >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  });

  objectBodies[catalogId - 1] = str(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  objectBodies[pagesId - 1] = str(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`,
  );

  const headerBytes = str('%PDF-1.4\n');
  const chunks: Uint8Array[] = [headerBytes];
  const offsets: number[] = [0];
  let cursor = headerBytes.length;

  objectBodies.forEach((body, idx) => {
    offsets.push(cursor);
    const pre = str(`${idx + 1} 0 obj\n`);
    const post = str('\nendobj\n');
    chunks.push(pre, body, post);
    cursor += pre.length + body.length + post.length;
  });

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objectBodies.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objectBodies.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objectBodies.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(str(xref + trailer));

  const bytes = concatBytes(chunks);
  const safeFilename = config.filename.endsWith('.pdf') ? config.filename : `${config.filename}.pdf`;
  const base64 = uint8ToBase64(bytes);

  // Merge scene diagnostics + binary stream diagnostics cleanly
  const sceneDiag = scene.diagnostics;
  const combinedIssues: PdfDiagnosticItem[] = [...(sceneDiag?.issues ?? []), ...runtimeIssues];
  if (sliceResult.splitOversizedBlocks > 0) {
    combinedIssues.push({
      severity: 'warning',
      category: 'page-break',
      message: `${sliceResult.splitOversizedBlocks} block(s) taller than one page were split to prevent content loss.`,
    });
  }
  const overflowWarnings = combinedIssues
    .filter((i) => i.category === 'overflow' || i.category === 'clipping')
    .map((i) => (i.pageNumber ? `P${i.pageNumber}: ${i.message}` : i.message));
  const extraClippingCount = runtimeIssues.filter((i) => i.category === 'clipping').length;
  const extraOverflowCount = runtimeIssues.filter((i) => i.category === 'overflow').length;

  const embeddedBaseFonts = Array.from(usedFonts).map((k) => BASE_FONT_NAMES[k]);
  const fontStatus: FontDiagnostics = sceneDiag?.fontStatus
    ? { ...sceneDiag.fontStatus, embeddedBaseFonts }
    : {
        embeddedBaseFonts,
        fallbackRasterizedRuns: 0,
        webFontsLoaded: [],
        failedWebFonts: [],
        backendNote:
          'Standard Latin text uses PDF Type1 WinAnsi vector fonts. Complex scripts/symbols/emoji require browser fallback rasterization.',
      };

  const result: PdfGenerationResult = {
    bytes,
    byteSize: bytes.length,
    pageCount: pageIds.length,
    filename: safeFilename,
    mimeType: 'application/pdf',
    geometry,
    diagnostics: {
      pageCount: pageIds.length,
      preventedSplits: sliceResult.preventedSplits,
      repeatedTableHeaders: repeatedHeadersCount,
      orphanHeadingFixes: sliceResult.orphanHeadingFixes,
      explicitBreaks: sliceResult.explicitBreaksApplied,
      splitOversizedBlocks: sliceResult.splitOversizedBlocks,
      overflowWarnings,
      averageFillPercent: Math.min(100, Math.round((scene.heightPx / (pageIds.length * pageHeightPx)) * 100)),
      pageDimensionsMm: { width: geometry.widthMm, height: geometry.heightMm },
      marginsMm: sceneDiag?.marginsMm ?? { ...geometry.marginMm },
      printableWidthMm: sceneDiag?.printableWidthMm ?? geometry.contentWidthMm,
      horizontalOverflowCount: (sceneDiag?.horizontalOverflowCount ?? 0) + extraOverflowCount + extraClippingCount,
      verticalClippingCount: sceneDiag?.verticalClippingCount ?? 0,
      issues: combinedIssues,
      missingGlyphs: sceneDiag?.missingGlyphs ?? [],
      fontStatus,
      unsupportedCss: sceneDiag?.unsupportedCss ?? [],
      mediaWarnings: sceneDiag?.mediaWarnings ?? [],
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
