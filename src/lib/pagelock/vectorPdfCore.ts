/**
 * luma-pdf — Zero-Dependency Pure-TypeScript Vector PDF 1.4 Core Engine
 *
 * Converts a normalized vector scene (rectangles with per-corner radii, transformed
 * polygons for skewX/rotate/scale, crisp deduplicated borders, and exact positioned
 * selectable text runs) into a tiny, standards-compliant PDF 1.4 binary.
 *
 * Zero external dependencies. Works in Browser and Node.js.
 */

import { PdfRenderError } from './errors';
import { computeSmartPageSlices, type PageSlice } from './imagePdfWriter';
import type { PdfConfig, PdfGenerationResult, ResolvedPageGeometry } from './types';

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

export interface VectorRectOp {
  kind: 'rect';
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fill: RgbColor;
  radii: CornerRadiiPx;
}

export interface VectorQuadOp {
  kind: 'quad';
  z: number;
  points: [
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
    { x: number; y: number },
  ];
  fill: RgbColor;
}

export interface VectorBorderLineOp {
  kind: 'line';
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  color: RgbColor;
  dashed?: boolean;
}

export type PdfBaseFontKey = 'F1' | 'F2' | 'F3' | 'F4' | 'F5' | 'F6' | 'F7' | 'F8';

export interface VectorTextOp {
  kind: 'text';
  z: number;
  text: string;
  x: number; // px left edge of line box
  y: number; // px baseline Y
  boxWidth: number; // px rendered line box width from DOM Range
  fontSizePx: number;
  fontKey: PdfBaseFontKey;
  color: RgbColor;
  letterSpacingPx: number;
  textAlign: 'left' | 'center' | 'right';
}

export type PdfPathCmd =
  | { cmd: 'm'; x: number; y: number }
  | { cmd: 'l'; x: number; y: number }
  | { cmd: 'c'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { cmd: 'h' };

export interface VectorSvgPathOp {
  kind: 'svg-path';
  z: number;
  commands: PdfPathCmd[];
  fill?: RgbColor;
  stroke?: RgbColor;
  strokeWidthPx?: number;
  strokeLinecap?: 'butt' | 'round' | 'square';
  strokeLinejoin?: 'miter' | 'round' | 'bevel';
  evenOdd?: boolean;
}

export interface VectorImageOp {
  kind: 'image';
  z: number;
  x: number;
  y: number;
  w: number;
  h: number;
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  radii?: CornerRadiiPx;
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

export interface VectorScene {
  widthPx: number;
  heightPx: number;
  ops: VectorOp[];
  avoidBoxes: Array<{ top: number; bottom: number }>;
  repeatingHeaders: RepeatingTableHeader[];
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
): number {
  if (!text) return 0;
  const isMono = fontKey === 'F7' || fontKey === 'F8';
  const isBold = fontKey === 'F2' || fontKey === 'F4' || fontKey === 'F6' || fontKey === 'F8';
  const table = isBold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;

  let totalEm = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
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
    } else {
      totalEm += 556;
    }
  }

  const spacing = text.length > 1 ? letterSpacing * (text.length - 1) : 0;
  return (totalEm / 1000) * fontSize + spacing;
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

export function encodeWinAnsiPdfString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x5c) {
      out += '\\\\';
    } else if (code === 0x28) {
      out += '\\(';
    } else if (code === 0x29) {
      out += '\\)';
    } else if (code >= 0x20 && code <= 0x7e) {
      out += raw[i];
    } else if (code === 0xa0) {
      out += ' ';
    } else if (WINANSI_MAP[code] !== undefined) {
      out += '\\' + WINANSI_MAP[code].toString(8).padStart(3, '0');
    } else if (code >= 0xa1 && code <= 0xff) {
      out += '\\' + code.toString(8).padStart(3, '0');
    } else if (code === 0x20b9) {
      out += 'Rs.'; // INR symbol fallback for Type1 WinAnsi fonts
    } else {
      out += ' ';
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
// 2D CSS matrix transform helper (skewX, skewY, rotate, scale, translate)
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

  // Note: PDF Y goes UP, so visual top is (y + h), visual bottom is y.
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
  if (op.kind === 'rect' || op.kind === 'line' || op.kind === 'image') {
    return { top: op.y, bottom: op.y + op.h };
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
  return { top: op.y - op.fontSizePx, bottom: op.y + op.fontSizePx * 0.35 };
}

function renderOpsToStream(
  ops: VectorOp[],
  slice: PageSlice,
  scalePxToPt: number,
  pageWPt: number,
  pageHPt: number,
  offsetTopPt = 0,
  imageNameMap: Map<VectorImageOp, string> = new Map(),
): string {
  const lines: string[] = [];
  // White page backdrop + exact page clip box
  lines.push(`q 0 0 ${n2(pageWPt)} ${n2(pageHPt)} re W n`);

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

  const mapYTop = (yPx: number) => pageHPt - offsetTopPt - (yPx - slice.startY) * scalePxToPt;
  const sorted = [...ops].sort((a, b) => a.z - b.z);

  for (const op of sorted) {
    const bounds = opVerticalBounds(op);
    if (bounds.bottom < slice.startY - 2 || bounds.top > slice.endY + 2) continue;

    if (op.kind === 'rect') {
      if (op.w <= 0 || op.h <= 0) continue;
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
    } else if (op.kind === 'quad') {
      setFill(op.fill);
      const pts = op.points.map((p) => `${n2(p.x * scalePxToPt)} ${n2(mapYTop(p.y))}`);
      lines.push(`${pts[0]} m ${pts[1]} l ${pts[2]} l ${pts[3]} l h f`);
    } else if (op.kind === 'line') {
      if (op.w <= 0 || op.h <= 0) continue;
      setFill(op.color);
      lines.push(`${n2(op.x * scalePxToPt)} ${n2(mapYTop(op.y + op.h))} ${n2(op.w * scalePxToPt)} ${n2(op.h * scalePxToPt)} re f`);
    } else if (op.kind === 'svg-path') {
      if (!op.commands.length || (!op.fill && !op.stroke)) continue;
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
      if (op.fill && op.stroke) {
        setFill(op.fill);
        setStroke(op.stroke);
        const cap = op.strokeLinecap === 'round' ? 1 : op.strokeLinecap === 'square' ? 2 : 0;
        const join = op.strokeLinejoin === 'round' ? 1 : op.strokeLinejoin === 'bevel' ? 2 : 0;
        const lw = Math.max(0.2, (op.strokeWidthPx ?? 1) * scalePxToPt);
        lines.push(`${n2(lw)} w ${cap} J ${join} j ${pathParts.join(' ')} ${op.evenOdd ? 'B*' : 'B'}`);
      } else if (op.fill) {
        setFill(op.fill);
        lines.push(`${pathParts.join(' ')} ${op.evenOdd ? 'f*' : 'f'}`);
      } else if (op.stroke) {
        setStroke(op.stroke);
        const cap = op.strokeLinecap === 'round' ? 1 : op.strokeLinecap === 'square' ? 2 : 0;
        const join = op.strokeLinejoin === 'round' ? 1 : op.strokeLinejoin === 'bevel' ? 2 : 0;
        const lw = Math.max(0.2, (op.strokeWidthPx ?? 1) * scalePxToPt);
        lines.push(`${n2(lw)} w ${cap} J ${join} j ${pathParts.join(' ')} S`);
      }
    } else if (op.kind === 'image') {
      const name = imageNameMap.get(op);
      if (!name || op.w <= 0 || op.h <= 0) continue;
      const xPt = op.x * scalePxToPt;
      const wPt = op.w * scalePxToPt;
      const hPt = op.h * scalePxToPt;
      const yPt = mapYTop(op.y + op.h);
      const r = op.radii;
      const hasClip = r && (r.tl > 0.2 || r.tr > 0.2 || r.br > 0.2 || r.bl > 0.2);
      if (hasClip && r) {
        lines.push(
          `q ${emitRoundedRectPath(xPt, yPt, wPt, hPt, { tl: r.tl * scalePxToPt, tr: r.tr * scalePxToPt, br: r.br * scalePxToPt, bl: r.bl * scalePxToPt }, 'W n')} ${n2(wPt)} 0 0 ${n2(hPt)} ${n2(xPt)} ${n2(yPt)} cm /${name} Do Q`,
        );
      } else {
        lines.push(`q ${n2(wPt)} 0 0 ${n2(hPt)} ${n2(xPt)} ${n2(yPt)} cm /${name} Do Q`);
      }
      // Reset cached fill/stroke after graphics state pop just in case
      lastFill = '';
      lastStroke = '';
    } else if (op.kind === 'text') {
      const cleaned = op.text;
      if (!cleaned.trim()) continue;
      setFill(op.color);
      const fontSizePt = op.fontSizePx * scalePxToPt;
      const tcPt = op.letterSpacingPx * scalePxToPt;
      const pdfWidthPt = measurePdfTextWidth(cleaned, op.fontKey, fontSizePt, tcPt);
      const boxWPt = Math.max(1, op.boxWidth * scalePxToPt);

      // Lock Helvetica width cleanly to the DOM Range box so inline spans never collide or overflow badges
      let tz = 100;
      if (boxWPt > 4 && pdfWidthPt > boxWPt * 1.005) {
        tz = Math.max(76, (boxWPt / pdfWidthPt) * 100);
      }
      const effectiveWPt = pdfWidthPt * (tz / 100);

      let xPt = op.x * scalePxToPt;
      if (op.textAlign === 'right') {
        xPt = (op.x + op.boxWidth) * scalePxToPt - effectiveWPt;
      } else if (op.textAlign === 'center') {
        xPt = (op.x + op.boxWidth / 2) * scalePxToPt - effectiveWPt / 2;
      }

      const yPt = mapYTop(op.y);
      const encoded = encodeWinAnsiPdfString(cleaned);
      const tcOp = Math.abs(tcPt) > 0.02 ? ` ${n2(tcPt)} Tc` : '';
      const tzOp = tz < 99.8 ? ` ${n2(tz)} Tz` : '';
      const resetTc = Math.abs(tcPt) > 0.02 ? ' 0 Tc' : '';
      const resetTz = tz < 99.8 ? ' 100 Tz' : '';

      lines.push(
        `BT /${op.fontKey} ${n2(fontSizePt)} Tf${tcOp}${tzOp} 1 0 0 1 ${n2(xPt)} ${n2(yPt)} Tm (${encoded}) Tj${resetTc}${resetTz} ET`,
      );
    }
  }

  lines.push('Q');
  return lines.join('\n');
}

/**
 * Compiles a VectorScene into a compact, 100% selectable, zero-dependency PDF 1.4 binary.
 * Supports pure vector shapes, inline SVG vector paths, and embedded JPEG logo/image XObjects.
 */
export function buildVectorPdfBinary(
  scene: VectorScene,
  geometry: ResolvedPageGeometry,
  config: PdfConfig,
  durationMs = 0,
): PdfGenerationResult {
  if (!scene.ops.length) {
    throw new PdfRenderError('Cannot build vector PDF from an empty scene.');
  }

  const pageWPt = geometry.widthPt;
  const pageHPt = geometry.heightPt;
  const scalePxToPt = pageWPt / Math.max(1, scene.widthPx);
  const pageHeightPx = pageHPt / scalePxToPt;

  const slices = computeSmartPageSlices(scene.heightPx, pageHeightPx, scene.avoidBoxes);
  const usedFonts = new Set<PdfBaseFontKey>();
  for (const op of scene.ops) {
    if (op.kind === 'text') usedFonts.add(op.fontKey);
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

  // Register unique image XObjects (lossless JPEG DCTDecode streams)
  const imageNameMap = new Map<VectorImageOp, string>();
  const xObjEntries: string[] = [];
  let imgIdx = 1;
  const collectImageOp = (op: VectorOp) => {
    if (op.kind !== 'image' || imageNameMap.has(op)) return;
    const name = `Im${imgIdx++}`;
    imageNameMap.set(op, name);
    const hdr = str(
      `<< /Type /XObject /Subtype /Image /Width ${op.pixelWidth} /Height ${op.pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${op.jpegBytes.length} >>\nstream\n`,
    );
    const id = addObj(concatBytes([hdr, op.jpegBytes, str('\nendstream')]));
    xObjEntries.push(`/${name} ${id} 0 R`);
  };
  for (const op of scene.ops) collectImageOp(op);
  for (const th of scene.repeatingHeaders) {
    for (const op of th.ops) collectImageOp(op);
  }

  const fontDict = Array.from(fontObjIds.entries())
    .map(([k, id]) => `/${k} ${id} 0 R`)
    .join(' ');
  const xObjectDict = xObjEntries.length > 0 ? ` /XObject << ${xObjEntries.join(' ')} >>` : '';

  const pageIds: number[] = [];
  let repeatedHeadersCount = 0;

  slices.forEach((slice, pageIdx) => {
    let offsetTopPt = 0;
    const streamParts: string[] = [];

    // Automatic repeating <thead> on continuation pages when a table spans across the break
    if (pageIdx > 0 && config.pagination.repeatTableHeaders) {
      const spanning = scene.repeatingHeaders.find(
        (th) => th.tableTop < slice.startY - th.headerHeight && th.tableBottom > slice.startY + 12,
      );
      if (spanning) {
        repeatedHeadersCount += 1;
        const headerSlice: PageSlice = {
          startY: spanning.headerTop,
          endY: spanning.headerTop + spanning.headerHeight,
          height: spanning.headerHeight,
        };
        const topPadPt = geometry.marginMm.top * (72 / 25.4) * 0.5;
        streamParts.push(
          renderOpsToStream(spanning.ops, headerSlice, scalePxToPt, pageWPt, pageHPt, topPadPt, imageNameMap),
        );
        offsetTopPt = topPadPt + spanning.headerHeight * scalePxToPt + 2;
      }
    }

    streamParts.push(
      renderOpsToStream(scene.ops, slice, scalePxToPt, pageWPt, pageHPt, offsetTopPt, imageNameMap),
    );
    const stream = streamParts.join('\n');
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWPt} ${pageHPt}] /Resources << /Font << ${fontDict} >>${xObjectDict} >> /Contents ${contentId} 0 R >>`,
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

  const result: PdfGenerationResult = {
    bytes,
    byteSize: bytes.length,
    pageCount: pageIds.length,
    filename: safeFilename,
    mimeType: 'application/pdf',
    geometry,
    diagnostics: {
      pageCount: pageIds.length,
      preventedSplits: scene.avoidBoxes.length,
      repeatedTableHeaders: repeatedHeadersCount,
      orphanHeadingFixes: 0,
      explicitBreaks: 0,
      overflowWarnings: [],
      averageFillPercent: Math.min(100, Math.round((scene.heightPx / (pageIds.length * pageHeightPx)) * 100)),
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
