/**
 * luma-pdf — Zero-Dependency Unicode Analysis, Fallback Shaping & Alpha-Mask Rasterizer
 *
 * Provides:
 * 1. Exact Unicode code-point scanning for WinAnsi compatibility (never silently drops
 *    non-WinAnsi code points or splits UTF-16 surrogate pairs).
 * 2. Script classification (Tamil, Devanagari/Hindi, Math, Arrows, Emoji, Currency, etc.).
 * 3. Zero-dependency zlib/FlateDecode compressor (using native CompressionStream when available,
 *    with valid RFC 1950 uncompressed stored-block fallback).
 * 4. High-DPI transparent alpha-masked canvas text rasterizer for non-WinAnsi runs so complex
 *    Indic shaping (Tamil, Hindi), math symbols, arrows, currency symbols (₹), and full-color
 *    emoji render crisply over any background (including rotated watermarks) with zero opaque box.
 * 5. Pixel-ink missing-glyph detection so genuinely unsupported characters are explicitly flagged.
 */

import type { MissingGlyphEntry } from './types';
import type { SelectableTextRun } from './unicodePdfFont';

const WINANSI_EXTRA_CODES = new Set<number>([
  0x20ac, // €
  0x201a,
  0x0192,
  0x201e,
  0x2026, // …
  0x2020,
  0x2021,
  0x02c6,
  0x2030,
  0x0160,
  0x2039,
  0x0152,
  0x2018, // ‘
  0x2019, // ’
  0x201c, // “
  0x201d, // ”
  0x2022, // •
  0x2013, // –
  0x2014, // —
  0x02dc,
  0x2122, // ™
  0x0161,
  0x203a,
  0x0153,
  0x0178,
]);

export function isWinAnsiCodePoint(cp: number): boolean {
  if (cp === 0x09 || cp === 0x0a || cp === 0x0d) return true;
  if (cp >= 0x20 && cp <= 0x7e) return true;
  if (cp >= 0xa0 && cp <= 0xff) return true;
  return WINANSI_EXTRA_CODES.has(cp);
}

export function canEncodeWinAnsi(text: string): boolean {
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined) continue;
    if (!isWinAnsiCodePoint(cp)) return false;
  }
  return true;
}

export type UnicodeScriptKind =
  | 'tamil'
  | 'devanagari'
  | 'indic-other'
  | 'arabic'
  | 'cjk'
  | 'cyrillic'
  | 'greek'
  | 'math'
  | 'arrows'
  | 'emoji'
  | 'currency'
  | 'latin-ext'
  | 'symbols'
  | 'other';

export function isEmojiCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1f300 && cp <= 0x1faff) || // Misc symbols, emoticons, transport, supplemental
    (cp >= 0x2600 && cp <= 0x27bf) || // Misc symbols & dingbats (✅ ⚠️ ★ ☀)
    (cp >= 0x2300 && cp <= 0x23ff) || // Misc technical (⏰ ⌛)
    (cp >= 0x1f1e6 && cp <= 0x1f1ff) || // Regional indicators
    cp === 0x2b50 ||
    cp === 0x2b55 ||
    cp === 0x2705 ||
    cp === 0x274c ||
    cp === 0x26a0 ||
    cp === 0xfe0f ||
    cp === 0x200d
  );
}

export function classifyCodePoint(cp: number): UnicodeScriptKind {
  if (cp >= 0x0b80 && cp <= 0x0bff) return 'tamil';
  if (cp >= 0x0900 && cp <= 0x097f) return 'devanagari';
  if (cp >= 0x0980 && cp <= 0x0d7f) return 'indic-other';
  if ((cp >= 0x0600 && cp <= 0x06ff) || (cp >= 0x0750 && cp <= 0x077f)) return 'arabic';
  if (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3040 && cp <= 0x30ff) ||
    (cp >= 0xac00 && cp <= 0xd7af)
  ) {
    return 'cjk';
  }
  if (cp >= 0x0400 && cp <= 0x04ff) return 'cyrillic';
  if (cp >= 0x0370 && cp <= 0x03ff) return 'greek';
  if (cp >= 0x2190 && cp <= 0x21ff) return 'arrows';
  if (cp >= 0x27f0 && cp <= 0x27ff) return 'arrows';
  if (cp >= 0x2900 && cp <= 0x297f) return 'arrows';
  if (
    (cp >= 0x2200 && cp <= 0x22ff) || // Mathematical Operators (∑ ∫ ≠ ≤ ≥ √ ∞)
    (cp >= 0x2070 && cp <= 0x209f) || // Superscripts/subscripts (ᵢ ² ³)
    (cp >= 0x2a00 && cp <= 0x2aff) || // Supplemental Math Operators
    cp === 0x2212 ||
    cp === 0x2248
  ) {
    return 'math';
  }
  if (cp >= 0x20a0 && cp <= 0x20cf) return 'currency'; // ₹ ₿ ₩ ₫ ₺ etc.
  if (isEmojiCodePoint(cp)) return 'emoji';
  if (cp >= 0x0100 && cp <= 0x024f) return 'latin-ext';
  if (cp >= 0x2500 && cp <= 0x25ff) return 'symbols';
  return 'other';
}

export interface UnicodeAnalysis {
  requiresFallback: boolean;
  hasEmoji: boolean;
  scripts: UnicodeScriptKind[];
  nonWinAnsiChars: Array<{ char: string; codePoint: string; script: UnicodeScriptKind; count: number; isEmoji: boolean }>;
}

/**
 * Inspects a string by full Unicode code points (safe for surrogate pairs / emoji).
 */
export function analyzeTextUnicode(text: string): UnicodeAnalysis {
  const counts = new Map<number, { char: string; script: UnicodeScriptKind; count: number; isEmoji: boolean }>();
  const scriptSet = new Set<UnicodeScriptKind>();
  let hasEmoji = false;

  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp === undefined || isWinAnsiCodePoint(cp)) continue;
    // Skip zero-width joiner / variation selectors from missing-glyph lists
    if (cp === 0xfe0f || cp === 0xfe0e || cp === 0x200d || cp === 0x200b || cp === 0x200c) {
      if (cp === 0xfe0f || cp === 0x200d) hasEmoji = true;
      continue;
    }
    const script = classifyCodePoint(cp);
    const emoji = isEmojiCodePoint(cp);
    if (emoji) hasEmoji = true;
    scriptSet.add(script);
    const prev = counts.get(cp);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(cp, { char: ch, script, count: 1, isEmoji: emoji });
    }
  }

  const nonWinAnsiChars = Array.from(counts.entries()).map(([cp, info]) => ({
    char: info.char,
    codePoint: `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`,
    script: info.script,
    count: info.count,
    isEmoji: info.isEmoji,
  }));

  return {
    requiresFallback: nonWinAnsiChars.length > 0,
    hasEmoji,
    scripts: Array.from(scriptSet),
    nonWinAnsiChars,
  };
}

// ---------------------------------------------------------------------------
// Zero-dependency RFC 1950 zlib / FlateDecode compressor
// ---------------------------------------------------------------------------
function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function wrapZlibStored(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  let pos = 0;
  out[pos++] = 0x78; // CMF
  out[pos++] = 0x01; // FLG (check bits valid for 0x7801 % 31 === 0)

  let offset = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = Math.min(maxBlock, raw.length - offset);
    const isFinal = i === numBlocks - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    if (len > 0) {
      out.set(raw.subarray(offset, offset + len), pos);
      pos += len;
      offset += len;
    }
  }

  const checksum = adler32(raw);
  out[pos++] = (checksum >>> 24) & 0xff;
  out[pos++] = (checksum >>> 16) & 0xff;
  out[pos++] = (checksum >>> 8) & 0xff;
  out[pos++] = checksum & 0xff;
  return out;
}

export async function deflateZlib(raw: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'function') {
    try {
      const cs = new CompressionStream('deflate');
      const writer = cs.writable.getWriter();
      const copy = new Uint8Array(raw.byteLength);
      copy.set(raw);
      void writer.write(copy);
      void writer.close();
      const reader = cs.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.length;
        }
      }
      const out = new Uint8Array(total);
      let pos = 0;
      for (const c of chunks) {
        out.set(c, pos);
        pos += c.length;
      }
      return out;
    } catch {
      return wrapZlibStored(raw);
    }
  }
  return wrapZlibStored(raw);
}

// ---------------------------------------------------------------------------
// Canvas RGBA -> PDF FlateDecode DeviceRGB + /SMask DeviceGray extractor
// ---------------------------------------------------------------------------
export interface CompressedRgbaImage {
  rgbFlateBytes: Uint8Array;
  alphaFlateBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  hasAnyInk: boolean;
}

export async function canvasToFlateRgba(canvas: HTMLCanvasElement): Promise<CompressedRgbaImage | null> {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width < 1 || canvas.height < 1) return null;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const pxCount = canvas.width * canvas.height;
  const rgb = new Uint8Array(pxCount * 3);
  const alpha = new Uint8Array(pxCount);
  let hasAnyInk = false;

  const data = img.data;
  for (let i = 0, rIdx = 0; i < pxCount; i++, rIdx += 3) {
    const off = i * 4;
    const a = data[off + 3];
    if (a > 6) hasAnyInk = true;
    rgb[rIdx] = data[off];
    rgb[rIdx + 1] = data[off + 1];
    rgb[rIdx + 2] = data[off + 2];
    alpha[i] = a;
  }

  const [rgbFlateBytes, alphaFlateBytes] = await Promise.all([deflateZlib(rgb), deflateZlib(alpha)]);
  return {
    rgbFlateBytes,
    alphaFlateBytes,
    pixelWidth: canvas.width,
    pixelHeight: canvas.height,
    hasAnyInk,
  };
}

const FALLBACK_FONT_STACK =
  '"Noto Sans", "Noto Sans Tamil", "Noto Sans Devanagari", "Noto Sans Telugu", "Noto Sans Kannada", "Noto Sans Malayalam", "Noto Sans Bengali", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Noto Sans Arabic", "Noto Sans CJK SC", "DejaVu Sans", "Liberation Sans", "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif';

export function buildUnicodeFontStack(computedFamily: string): string {
  const cleaned = (computedFamily || '').trim();
  if (!cleaned) return FALLBACK_FONT_STACK;
  return `${cleaned}, ${FALLBACK_FONT_STACK}`;
}

/**
 * Checks whether a single non-ASCII character renders distinct visible ink (not empty space / tofu)
 * on the current browser's font fallback stack.
 */
let tofuSignatureCache: string | null = null;
function getTofuCanvasProbe(ctx: CanvasRenderingContext2D, fontSpec: string): string {
  if (tofuSignatureCache) return tofuSignatureCache;
  ctx.clearRect(0, 0, 48, 48);
  ctx.font = fontSpec;
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.fillText('\uFFFD', 4, 4);
  const d = ctx.getImageData(0, 0, 48, 48).data;
  let ink = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 20) ink++;
  tofuSignatureCache = `${ctx.measureText('\uFFFD').width.toFixed(1)}:${ink}`;
  return tofuSignatureCache;
}

export function probeCharGlyphAvailability(
  char: string,
  computedFamily: string,
  probeCanvas?: HTMLCanvasElement,
): boolean {
  if (typeof document === 'undefined') return true;
  const cp = char.codePointAt(0);
  if (cp === undefined || /\s/.test(char) || cp === 0xfe0f || cp === 0x200d) return true;
  const canvas = probeCanvas ?? document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return true;

  const fontSpec = `24px ${buildUnicodeFontStack(computedFamily)}`;
  const tofuSig = getTofuCanvasProbe(ctx, fontSpec);

  ctx.clearRect(0, 0, 48, 48);
  ctx.font = fontSpec;
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.fillText(char, 4, 4);
  const d = ctx.getImageData(0, 0, 48, 48).data;
  let ink = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 20) ink++;
  if (ink === 0) return false;
  const sig = `${ctx.measureText(char).width.toFixed(1)}:${ink}`;
  // Treat identical match to replacement character U+FFFD as missing glyph (except U+FFFD itself)
  if (cp !== 0xfffd && sig === tofuSig) return false;
  return true;
}

/**
 * Merges detected Unicode entries into a shared document-level MissingGlyphEntry map.
 */
export function recordUnicodeDiagnostics(
  store: Map<string, MissingGlyphEntry>,
  analysis: UnicodeAnalysis,
  computedFamily: string,
  probeCanvas?: HTMLCanvasElement,
): void {
  for (const item of analysis.nonWinAnsiChars) {
    const existing = store.get(item.codePoint);
    if (existing) {
      existing.count += item.count;
      continue;
    }
    const available = probeCharGlyphAvailability(item.char, computedFamily, probeCanvas);
    store.set(item.codePoint, {
      char: item.char,
      codePoint: item.codePoint,
      script: item.script,
      count: item.count,
      renderedViaFallback: available,
      isEmoji: item.isEmoji,
    });
  }
}

export interface RasterizedUnicodeTextResult {
  image: CompressedRgbaImage;
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  /** Exact per-word positions in document CSS px for an invisible selectable/searchable PDF Unicode layer */
  selectableRuns: SelectableTextRun[];
}

/**
 * Renders a line of multilingual / symbol / emoji text onto a transparent high-DPI canvas
 * using the browser's full HarfBuzz/DirectWrite shaping engine + Unicode fallback stack.
 * Preserves exact baseline alignment, font weight/style, color, and alpha transparency.
 */
export async function rasterizeUnicodeTextLine(params: {
  text: string;
  x: number;
  rightX?: number;
  baselineY: number;
  boxWidth: number;
  textAlign?: 'left' | 'center' | 'right';
  fontSizePx: number;
  fontWeight: number;
  fontStyle: string;
  fontFamily: string;
  colorCss: string;
  letterSpacingPx: number;
  hasEmoji?: boolean;
}): Promise<RasterizedUnicodeTextResult | null> {
  if (typeof document === 'undefined' || !params.text.trim()) return null;

  const scale = params.hasEmoji ? 3 : 4;
  const weightToken = params.fontWeight >= 600 ? String(params.fontWeight) : '400';
  const styleToken = params.fontStyle === 'italic' || params.fontStyle === 'oblique' ? 'italic' : 'normal';
  const fontStack = buildUnicodeFontStack(params.fontFamily);
  const fontSpec = `${styleToken} ${weightToken} ${params.fontSizePx}px ${fontStack}`;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;
  mCtx.font = fontSpec;
  if ('letterSpacing' in mCtx && Math.abs(params.letterSpacingPx) > 0.05) {
    (mCtx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${params.letterSpacingPx}px`;
  }
  const metrics = mCtx.measureText(params.text);

  const padX = Math.max(3, Math.ceil(params.fontSizePx * 0.2));
  const padTop = Math.max(4, Math.ceil(params.fontSizePx * 0.35));
  const padBottom = Math.max(4, Math.ceil(params.fontSizePx * 0.35));

  const measuredW = metrics.width || params.boxWidth;
  const naturalW = Math.max(params.boxWidth, measuredW);
  const logicalW = Math.max(4, naturalW + padX * 2);
  const ascent = Math.max(params.fontSizePx * 0.9, metrics.actualBoundingBoxAscent || params.fontSizePx * 0.9);
  const descent = Math.max(params.fontSizePx * 0.35, metrics.actualBoundingBoxDescent || params.fontSizePx * 0.35);
  const logicalH = Math.max(params.fontSizePx * 1.4, ascent + descent + padTop + padBottom);

  const canvas = document.createElement('canvas');
  canvas.width = Math.min(4096, Math.max(2, Math.ceil(logicalW * scale)));
  canvas.height = Math.min(1024, Math.max(2, Math.ceil(logicalH * scale)));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.clearRect(0, 0, logicalW, logicalH);
  ctx.font = fontSpec;
  ctx.fillStyle = params.colorCss;
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx && Math.abs(params.letterSpacingPx) > 0.05) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${params.letterSpacingPx}px`;
  }

  const drawBaselineLocalY = padTop + ascent;
  ctx.fillText(params.text, padX, drawBaselineLocalY);

  const compressed = await canvasToFlateRgba(canvas);
  if (!compressed) return null;

  const drawW = canvas.width / scale;
  const drawH = canvas.height / scale;
  let drawX = params.x - padX;
  if (params.textAlign === 'right') {
    const rightX = params.rightX ?? params.x + params.boxWidth;
    drawX = rightX - (padX + measuredW);
  } else if (params.textAlign === 'center') {
    const centerX = params.x + params.boxWidth / 2;
    drawX = centerX - (padX + measuredW / 2);
  }

  // Compute pixel-accurate word boxes for invisible selectable/searchable PDF Unicode overlay
  const textOriginX = drawX + padX;
  const wordMatches = Array.from(params.text.matchAll(/\S+/g));
  const selectableRuns: SelectableTextRun[] = wordMatches.map((m, idx) => {
    const start = m.index ?? 0;
    const word = m[0];
    const end = start + word.length;
    const startW = start === 0 ? 0 : mCtx.measureText(params.text.slice(0, start)).width;
    const endW = mCtx.measureText(params.text.slice(0, end)).width;
    return {
      text: word,
      x: textOriginX + startW,
      w: Math.max(1, endW - startW),
      baselineY: params.baselineY,
      fontSizePx: params.fontSizePx,
      trailingSpace: idx < wordMatches.length - 1,
    };
  });

  return {
    image: compressed,
    drawX,
    drawY: params.baselineY - drawBaselineLocalY,
    drawW,
    drawH,
    selectableRuns,
  };
}
