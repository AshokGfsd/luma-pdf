import { PdfEnvironmentError, PdfRenderError } from './errors';
import { PT_PER_MM } from './geometry';
import { interpolateTokens, paginateBlocks } from './pagination';
import type { DocumentBlock, PdfConfig, PdfGenerationResult, ResolvedPageGeometry } from './types';

/** Map common Unicode typography into PDF WinAnsiEncoding octal escape codes so glyphs like — and · render natively. */
function escapePdfText(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const code = input.charCodeAt(i);

    if (ch === '\\') {
      out += '\\\\';
    } else if (ch === '(') {
      out += '\\(';
    } else if (ch === ')') {
      out += '\\)';
    } else if (code >= 0x20 && code <= 0x7e) {
      out += ch;
    } else if (ch === '\u2014') {
      out += '\\227'; // em dash —
    } else if (ch === '\u2013') {
      out += '\\226'; // en dash –
    } else if (ch === '\u2022') {
      out += '\\225'; // bullet •
    } else if (ch === '\u2018') {
      out += '\\221'; // left single quote ‘
    } else if (ch === '\u2019') {
      out += '\\222'; // right single quote ’
    } else if (ch === '\u201c') {
      out += '\\223'; // left double quote “
    } else if (ch === '\u201d') {
      out += '\\224'; // right double quote ”
    } else if (ch === '\u2026') {
      out += '\\205'; // ellipsis …
    } else if (ch === '\u00b7') {
      out += '\\267'; // middle dot ·
    } else if (ch === '\u00d7') {
      out += '\\327'; // multiplication ×
    } else if (ch === '\u00a9') {
      out += '\\251'; // copyright ©
    } else if (ch === '\u00ae') {
      out += '\\256'; // registered ®
    } else if (ch === '\u20ac') {
      out += '\\200'; // euro €
    } else if (ch === '\u00a3') {
      out += '\\243'; // pound £
    } else if (ch === '\u20b9') {
      out += 'INR ';
    } else if (code >= 0xa0 && code <= 0xff) {
      out += `\\${code.toString(8).padStart(3, '0')}`;
    } else {
      out += ' ';
    }
  }
  return out;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return [0.31, 0.27, 0.9];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))];
}

function wrapText(text: string, maxWidthPt: number, fontSizePt: number): string[] {
  const avgCharWidthPt = fontSizePt * 0.5;
  const maxChars = Math.max(12, Math.floor(maxWidthPt / avgCharWidthPt));
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (candidate.length <= maxChars) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function getFontPair(family: PdfConfig['style']['fontFamily']): { regular: string; bold: string } {
  if (family === 'georgia') {
    return { regular: 'Times-Roman', bold: 'Times-Bold' };
  }
  if (family === 'mono') {
    return { regular: 'Courier', bold: 'Courier-Bold' };
  }
  return { regular: 'Helvetica', bold: 'Helvetica-Bold' };
}

class PageStreamBuilder {
  private ops: string[] = [];
  constructor(private readonly pageHeightPt: number) {}

  private yPdf(topMm: number): number {
    return Number((this.pageHeightPt - topMm * PT_PER_MM).toFixed(2));
  }

  /** Builds a PDF cubic-Bezier rounded rectangle path in PDF bottom-left coordinates. */
  private roundedRectPath(xMm: number, topMm: number, wMm: number, hMm: number, radiusMm: number): string {
    const x = xMm * PT_PER_MM;
    const w = wMm * PT_PER_MM;
    const h = hMm * PT_PER_MM;
    const y = this.pageHeightPt - (topMm + hMm) * PT_PER_MM;
    const r = Math.min(radiusMm * PT_PER_MM, w / 2, h / 2);
    const k = r * 0.5522847498;
    const f = (n: number) => n.toFixed(2);

    return [
      `${f(x + r)} ${f(y)} m`,
      `${f(x + w - r)} ${f(y)} l`,
      `${f(x + w - r + k)} ${f(y)} ${f(x + w)} ${f(y + r - k)} ${f(x + w)} ${f(y + r)} c`,
      `${f(x + w)} ${f(y + h - r)} l`,
      `${f(x + w)} ${f(y + h - r + k)} ${f(x + w - r + k)} ${f(y + h)} ${f(x + w - r)} ${f(y + h)} c`,
      `${f(x + r)} ${f(y + h)} l`,
      `${f(x + r - k)} ${f(y + h)} ${f(x)} ${f(y + h - r + k)} ${f(x)} ${f(y + h - r)} c`,
      `${f(x)} ${f(y + r)} l`,
      `${f(x)} ${f(y + r - k)} ${f(x + r - k)} ${f(y)} ${f(x + r)} ${f(y)} c`,
      'h',
    ].join(' ');
  }

  public fillRect(xMm: number, topMm: number, wMm: number, hMm: number, hex: string): void {
    const [r, g, b] = hexToRgb01(hex);
    const x = (xMm * PT_PER_MM).toFixed(2);
    const w = (wMm * PT_PER_MM).toFixed(2);
    const h = (hMm * PT_PER_MM).toFixed(2);
    const y = (this.pageHeightPt - (topMm + hMm) * PT_PER_MM).toFixed(2);
    this.ops.push(`q ${r} ${g} ${b} rg ${x} ${y} ${w} ${h} re f Q`);
  }

  public fillRoundedRect(xMm: number, topMm: number, wMm: number, hMm: number, radiusMm: number, hex: string): void {
    const [r, g, b] = hexToRgb01(hex);
    this.ops.push(`q ${r} ${g} ${b} rg ${this.roundedRectPath(xMm, topMm, wMm, hMm, radiusMm)} f Q`);
  }

  public strokeRoundedRect(
    xMm: number,
    topMm: number,
    wMm: number,
    hMm: number,
    radiusMm: number,
    hex: string,
    lineWidth = 0.65,
  ): void {
    const [r, g, b] = hexToRgb01(hex);
    this.ops.push(`q ${r} ${g} ${b} RG ${lineWidth} w ${this.roundedRectPath(xMm, topMm, wMm, hMm, radiusMm)} S Q`);
  }

  /** Draws a crisp accent bar clipped strictly inside the rounded top corners of a card. */
  public fillClippedTopBar(
    xMm: number,
    topMm: number,
    wMm: number,
    hMm: number,
    radiusMm: number,
    barHeightMm: number,
    hex: string,
  ): void {
    const [r, g, b] = hexToRgb01(hex);
    const x = (xMm * PT_PER_MM).toFixed(2);
    const w = (wMm * PT_PER_MM).toFixed(2);
    const bh = (barHeightMm * PT_PER_MM).toFixed(2);
    const by = (this.pageHeightPt - (topMm + barHeightMm) * PT_PER_MM).toFixed(2);
    this.ops.push(
      `q ${this.roundedRectPath(xMm, topMm, wMm, hMm, radiusMm)} W n ${r} ${g} ${b} rg ${x} ${by} ${w} ${bh} re f Q`,
    );
  }

  public fillClippedHeaderRow(
    xMm: number,
    topMm: number,
    wMm: number,
    hMm: number,
    radiusMm: number,
    headerHeightMm: number,
    hex: string,
  ): void {
    const [r, g, b] = hexToRgb01(hex);
    const x = (xMm * PT_PER_MM).toFixed(2);
    const w = (wMm * PT_PER_MM).toFixed(2);
    const hh = (headerHeightMm * PT_PER_MM).toFixed(2);
    const hy = (this.pageHeightPt - (topMm + headerHeightMm) * PT_PER_MM).toFixed(2);
    this.ops.push(
      `q ${this.roundedRectPath(xMm, topMm, wMm, hMm, radiusMm)} W n ${r} ${g} ${b} rg ${x} ${hy} ${w} ${hh} re f Q`,
    );
  }

  public line(x1Mm: number, y1Mm: number, x2Mm: number, y2Mm: number, hex: string, lineWidth = 0.5): void {
    const [r, g, b] = hexToRgb01(hex);
    this.ops.push(
      `q ${r} ${g} ${b} RG ${lineWidth} w ${(x1Mm * PT_PER_MM).toFixed(2)} ${this.yPdf(y1Mm)} m ${(x2Mm * PT_PER_MM).toFixed(2)} ${this.yPdf(y2Mm)} l S Q`,
    );
  }

  public text(
    str: string,
    xMm: number,
    baselineTopMm: number,
    fontSizePt: number,
    hex: string,
    bold = false,
    align: 'left' | 'right' | 'center' = 'left',
  ): void {
    if (!str) return;
    const [r, g, b] = hexToRgb01(hex);
    const fontKey = bold ? 'F2' : 'F1';
    const safe = escapePdfText(str);
    // Count printed chars rather than escape sequence length for accurate right/center alignment
    const printedLen = str.length;
    const widthFactor = bold ? 0.525 : 0.485;
    const estWidthPt = printedLen * fontSizePt * widthFactor;
    let xPt = xMm * PT_PER_MM;
    if (align === 'right') xPt -= estWidthPt;
    if (align === 'center') xPt -= estWidthPt / 2;

    this.ops.push(
      `BT /${fontKey} ${fontSizePt.toFixed(1)} Tf ${r} ${g} ${b} rg 1 0 0 1 ${xPt.toFixed(2)} ${this.yPdf(baselineTopMm)} Tm (${safe}) Tj ET`,
    );
  }

  public build(): string {
    return this.ops.join('\n');
  }
}

function drawBlock(
  stream: PageStreamBuilder,
  block: DocumentBlock,
  xMm: number,
  topMm: number,
  widthMm: number,
  config: PdfConfig,
): void {
  const accent = config.style.accentColor;
  const textPrimary = config.style.paperTheme === 'slate' ? '#f8fafc' : '#111827';
  const textMuted = config.style.paperTheme === 'slate' ? '#94a3b8' : '#4b5563';
  const surface =
    config.style.paperTheme === 'slate'
      ? '#1e293b'
      : config.style.paperTheme === 'warm'
        ? '#f5f0e8'
        : '#f8fafc';
  const border = config.style.paperTheme === 'slate' ? '#334155' : '#e2e8f0';
  const basePt = config.style.baseFontSizePt;
  const radius = 2.6;

  if (block.kind === 'hero') {
    const h = block.estimatedHeightMm;
    stream.fillRoundedRect(xMm, topMm, widthMm, h, radius, surface);
    stream.fillClippedTopBar(xMm, topMm, widthMm, h, radius, 1.35, accent);
    stream.strokeRoundedRect(xMm, topMm, widthMm, h, radius, border, 0.65);

    let cy = topMm + 9.2;
    if (block.badgeText) {
      stream.text(block.badgeText.toUpperCase(), xMm + 5.5, cy, 7.2, accent, true);
      cy += 6.2;
    }
    if (block.title) {
      stream.text(block.title, xMm + 5.5, cy, Math.max(14, basePt + 6.5), textPrimary, true);
      cy += 5.8;
    }
    if (block.subtitle) {
      const lines = wrapText(block.subtitle, (widthMm - 11) * PT_PER_MM, basePt - 1);
      for (const line of lines.slice(0, 2)) {
        stream.text(line, xMm + 5.5, cy, basePt - 1, textMuted, false);
        cy += 4.2;
      }
    }
    if (block.meta && block.meta.length > 0) {
      const dividerY = topMm + h - 13.8;
      stream.line(xMm + 5.5, dividerY, xMm + widthMm - 5.5, dividerY, border, 0.5);
      const colW = (widthMm - 11) / block.meta.length;
      block.meta.forEach((m, idx) => {
        const mx = xMm + 5.5 + idx * colW;
        stream.text(m.label, mx, dividerY + 4.8, 6.8, textMuted, false);
        stream.text(m.value, mx, dividerY + 9.2, 8.6, textPrimary, true);
      });
    }
    return;
  }

  if (block.kind === 'heading') {
    if (block.title) {
      stream.text(block.title, xMm, topMm + 6.5, basePt + 2.8, textPrimary, true);
    }
    if (block.subtitle) {
      stream.text(block.subtitle, xMm, topMm + 11, basePt - 1.1, textMuted, false);
    }
    stream.line(xMm, topMm + block.estimatedHeightMm - 1.5, xMm + widthMm, topMm + block.estimatedHeightMm - 1.5, border, 0.5);
    return;
  }

  if (block.kind === 'paragraph') {
    let cy = topMm + 5;
    if (block.title) {
      stream.text(block.title, xMm, cy, basePt + 0.2, textPrimary, true);
      cy += 5.2;
    }
    const lines = wrapText(block.body ?? '', widthMm * PT_PER_MM, basePt - 0.8);
    const maxLines = Math.max(1, Math.floor((block.estimatedHeightMm - 5) / 4.2));
    for (const line of lines.slice(0, maxLines)) {
      stream.text(line, xMm, cy, basePt - 0.8, textMuted, false);
      cy += 4.2;
    }
    return;
  }

  if (block.kind === 'callout') {
    stream.fillRoundedRect(xMm, topMm, widthMm, block.estimatedHeightMm, radius, surface);
    stream.strokeRoundedRect(xMm, topMm, widthMm, block.estimatedHeightMm, radius, border, 0.65);
    let cy = topMm + 6.8;
    if (block.title) {
      stream.text(block.title, xMm + 5, cy, basePt - 0.2, textPrimary, true);
      cy += 4.8;
    }
    const lines = wrapText(block.body ?? '', (widthMm - 10) * PT_PER_MM, basePt - 1.1);
    for (const line of lines.slice(0, 4)) {
      stream.text(line, xMm + 5, cy, basePt - 1.1, textMuted, false);
      cy += 4.1;
    }
    return;
  }

  if (block.kind === 'kpi-row' && block.meta) {
    const gap = 3.2;
    const count = block.meta.length;
    const cardW = (widthMm - gap * (count - 1)) / count;
    block.meta.forEach((m, idx) => {
      const cx = xMm + idx * (cardW + gap);
      stream.fillRoundedRect(cx, topMm, cardW, block.estimatedHeightMm, radius, surface);
      stream.strokeRoundedRect(cx, topMm, cardW, block.estimatedHeightMm, radius, border, 0.65);
      stream.text(m.label, cx + 4.5, topMm + 7.2, 7.2, textMuted, false);
      stream.text(m.value, cx + 4.5, topMm + 14.2, Math.min(12.5, basePt + 2.5), textPrimary, true);
    });
    return;
  }

  if (block.kind === 'list' && block.items) {
    let cy = topMm + 5.5;
    if (block.title) {
      stream.text(block.title, xMm, cy, basePt + 0.2, textPrimary, true);
      cy += 5.4;
    }
    for (const item of block.items) {
      stream.text(`• ${item}`, xMm + 1.8, cy, basePt - 0.9, textMuted, false);
      cy += 4.6;
    }
    return;
  }

  if (block.kind === 'signature') {
    const colW = (widthMm - 12) / 2;
    stream.line(xMm, topMm + 14, xMm + colW, topMm + 14, border, 0.65);
    stream.line(xMm + colW + 12, topMm + 14, xMm + widthMm, topMm + 14, border, 0.65);
    stream.text(block.meta?.[0]?.label ?? 'Authorized Signature', xMm, topMm + 18.6, 7.5, textMuted, false);
    stream.text(block.meta?.[0]?.value ?? 'Finance Lead', xMm, topMm + 11.4, 8.8, textPrimary, true);
    stream.text(block.meta?.[1]?.label ?? 'Date', xMm + colW + 12, topMm + 18.6, 7.5, textMuted, false);
    stream.text(block.meta?.[1]?.value ?? 'December 30, 2026', xMm + colW + 12, topMm + 11.4, 8.8, textPrimary, true);
    return;
  }

  if (block.kind === 'divider') {
    stream.line(xMm, topMm + 2.5, xMm + widthMm, topMm + 2.5, border, 0.6);
    return;
  }

  if (block.kind === 'table' && block.rows) {
    let cy = topMm;
    if (block.title) {
      stream.text(block.title, xMm, cy + 4.8, basePt - 0.2, textPrimary, true);
      if (block.isContinuation) {
        stream.text('thead repeated', xMm + widthMm, cy + 4.8, 6.8, accent, true, 'right');
      }
      cy += 7.2;
    }
    const cols = block.columns ?? [];
    const colCount = Math.max(cols.length, block.rows[0]?.cells.length ?? 1);
    const weights =
      block.columnWidths && block.columnWidths.length === colCount
        ? block.columnWidths
        : Array.from({ length: colCount }, () => 100 / colCount);
    const weightSum = weights.reduce((a, b) => a + b, 0);
    const colWidthsMm = weights.map((w) => (w / weightSum) * widthMm);

    const headerH = cols.length > 0 ? 7.8 : 0;
    const rowH = 8.2;
    const totalTableH = headerH + block.rows.length * rowH;

    // Clipped rounded header fill
    if (headerH > 0) {
      stream.fillClippedHeaderRow(xMm, cy, widthMm, totalTableH, 2, headerH, surface);
      stream.line(xMm, cy + headerH, xMm + widthMm, cy + headerH, border, 0.5);
      let cx = xMm;
      cols.forEach((col, ci) => {
        const align = block.columnAlign?.[ci] ?? 'left';
        const tx =
          align === 'right'
            ? cx + colWidthsMm[ci] - 3
            : align === 'center'
              ? cx + colWidthsMm[ci] / 2
              : cx + 3;
        stream.text(col, tx, cy + 5.1, 7.3, textMuted, true, align);
        cx += colWidthsMm[ci];
      });
    }

    let rowY = cy + headerH;
    block.rows.forEach((row, rIdx) => {
      if (row.emphasis) {
        stream.fillRect(xMm + 0.15, rowY, widthMm - 0.3, rowH - 0.1, surface);
      }
      if (rIdx < block.rows!.length - 1) {
        stream.line(xMm, rowY + rowH, xMm + widthMm, rowY + rowH, border, 0.4);
      }
      let cx = xMm;
      row.cells.forEach((cell, ci) => {
        const align = block.columnAlign?.[ci] ?? 'left';
        const tx =
          align === 'right'
            ? cx + colWidthsMm[ci] - 3
            : align === 'center'
              ? cx + colWidthsMm[ci] / 2
              : cx + 3;
        stream.text(
          cell.slice(0, 48),
          tx,
          rowY + 5.4,
          7.8,
          row.emphasis ? textPrimary : textMuted,
          Boolean(row.emphasis),
          align,
        );
        cx += colWidthsMm[ci];
      });
      rowY += rowH;
    });

    // Outer rounded table border on top for crisp corners
    stream.strokeRoundedRect(xMm, cy, widthMm, totalTableH, 2, border, 0.6);
    return;
  }

  stream.fillRoundedRect(xMm, topMm, widthMm, block.estimatedHeightMm, radius, surface);
  stream.strokeRoundedRect(xMm, topMm, widthMm, block.estimatedHeightMm, radius, border, 0.6);
  stream.text(block.title ?? 'Custom HTML Section', xMm + 4.5, topMm + 6.5, basePt - 0.2, textPrimary, true);
  if (block.body) {
    const lines = wrapText(block.body, (widthMm - 9) * PT_PER_MM, basePt - 1.1);
    lines.slice(0, 3).forEach((l, i) => {
      stream.text(l, xMm + 4.5, topMm + 11.4 + i * 4.1, basePt - 1.1, textMuted, false);
    });
  }
}

function drawHeaderAndFooter(
  stream: PageStreamBuilder,
  config: PdfConfig,
  geometry: ResolvedPageGeometry,
  pageNumber: number,
  totalPages: number,
  hasHeader: boolean,
  hasFooter: boolean,
): void {
  const border = config.style.paperTheme === 'slate' ? '#334155' : '#e2e8f0';
  const muted = config.style.paperTheme === 'slate' ? '#94a3b8' : '#64748b';
  const xLeft = geometry.marginMm.left;
  const xRight = geometry.widthMm - geometry.marginMm.right;
  const xCenter = geometry.widthMm / 2;

  if (hasHeader) {
    const headerTop = geometry.marginMm.top;
    const baseY = headerTop + 4.2;
    stream.text(interpolateTokens(config.header.left, pageNumber, totalPages), xLeft, baseY, 7.3, muted, false, 'left');
    stream.text(interpolateTokens(config.header.center, pageNumber, totalPages), xCenter, baseY, 7.3, muted, false, 'center');
    stream.text(interpolateTokens(config.header.right, pageNumber, totalPages), xRight, baseY, 7.3, muted, false, 'right');
    if (config.header.borderRule) {
      stream.line(xLeft, headerTop + 6.2, xRight, headerTop + 6.2, border, 0.5);
    }
  }

  if (hasFooter) {
    const footerTop = geometry.heightMm - geometry.marginMm.bottom - config.footer.heightMm;
    if (config.footer.borderRule) {
      stream.line(xLeft, footerTop + 2.2, xRight, footerTop + 2.2, border, 0.5);
    }
    const baseY = footerTop + 6.8;
    stream.text(interpolateTokens(config.footer.left, pageNumber, totalPages), xLeft, baseY, 7.3, muted, false, 'left');
    stream.text(interpolateTokens(config.footer.center, pageNumber, totalPages), xCenter, baseY, 7.3, muted, false, 'center');
    stream.text(interpolateTokens(config.footer.right, pageNumber, totalPages), xRight, baseY, 7.3, muted, false, 'right');
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let binary = '';
    const chunkSize = 8192;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  const maybeBuffer = (
    globalThis as { Buffer?: { from: (u: Uint8Array) => { toString: (enc: string) => string } } }
  ).Buffer;
  if (maybeBuffer) {
    return maybeBuffer.from(bytes).toString('base64');
  }
  throw new PdfEnvironmentError('Base64 encoding is not available in this runtime.');
}

/**
 * Generates a real, standards-compliant PDF 1.4 binary document with exact MediaBox
 * dimensions, Bezier rounded corners, clipped accent bars, WinAnsi typography,
 * smart pagination, and repeating table headers.
 */
export function generatePdfBinary(blocks: DocumentBlock[], config: PdfConfig): PdfGenerationResult {
  const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    const { geometry, pages, diagnostics } = paginateBlocks(blocks, config);
    const fontPair = getFontPair(config.style.fontFamily);

    const objects: string[] = [];
    const addObject = (body: string): number => {
      objects.push(body);
      return objects.length;
    };

    const catalogId = addObject('');
    const pagesId = addObject('');
    const fontRegularId = addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${fontPair.regular} /Encoding /WinAnsiEncoding >>`,
    );
    const fontBoldId = addObject(
      `<< /Type /Font /Subtype /Type1 /BaseFont /${fontPair.bold} /Encoding /WinAnsiEncoding >>`,
    );
    const infoId = addObject(
      `<< /Title (${escapePdfText(config.metadata.title)}) /Author (${escapePdfText(config.metadata.author)}) /Subject (${escapePdfText(config.metadata.subject)}) /Keywords (${escapePdfText(config.metadata.keywords.join(', '))}) /Creator (${escapePdfText(config.metadata.creator ?? 'luma-pdf 1.0.0')}) >>`,
    );

    const pageIds: number[] = [];
    const bgHex =
      config.style.paperTheme === 'slate'
        ? '#0f172a'
        : config.style.paperTheme === 'warm'
          ? '#fcf9f4'
          : '#ffffff';

    for (const page of pages) {
      const builder = new PageStreamBuilder(geometry.heightPt);
      if (config.pagination.printBackgrounds) {
        builder.fillRect(0, 0, geometry.widthMm, geometry.heightMm, bgHex);
      }

      drawHeaderAndFooter(
        builder,
        config,
        geometry,
        page.pageNumber,
        page.totalPages,
        page.hasHeader,
        page.hasFooter,
      );

      // Keep crisp breathing room below the running header divider rule
      const headerBreathingMm = page.hasHeader ? config.header.heightMm + 1.8 : 0;
      const contentTopMm = geometry.marginMm.top + headerBreathingMm;
      for (const placed of page.blocks) {
        drawBlock(
          builder,
          placed.block,
          geometry.marginMm.left,
          contentTopMm + placed.yMm * geometry.scale,
          geometry.contentWidthMm,
          config,
        );
      }

      const streamBody = builder.build();
      const contentId = addObject(`<< /Length ${streamBody.length} >>\nstream\n${streamBody}\nendstream`);
      const pageId = addObject(
        `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${geometry.widthPt} ${geometry.heightPt}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`,
      );
      pageIds.push(pageId);
    }

    objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
    objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

    const encoder = new TextEncoder();
    const chunks: string[] = ['%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'];
    const offsets: number[] = [0];
    let byteCursor = encoder.encode(chunks[0]).length;

    objects.forEach((body, idx) => {
      offsets.push(byteCursor);
      const entry = `${idx + 1} 0 obj\n${body}\nendobj\n`;
      chunks.push(entry);
      byteCursor += encoder.encode(entry).length;
    });

    const xrefOffset = byteCursor;
    let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    const trailer = `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(xref, trailer);

    const bytes = encoder.encode(chunks.join(''));
    const safeFilename = config.filename.endsWith('.pdf') ? config.filename : `${config.filename}.pdf`;
    const base64 = uint8ToBase64(bytes);
    const endedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const result: PdfGenerationResult = {
      bytes,
      byteSize: bytes.length,
      pageCount: pages.length,
      filename: safeFilename,
      mimeType: 'application/pdf',
      geometry,
      diagnostics,
      base64,
      dataUrl: `data:application/pdf;base64,${base64}`,
      durationMs: Number(Math.max(0.2, endedAt - startedAt).toFixed(1)),
    };

    if (typeof Blob !== 'undefined') {
      result.blob = new Blob(
        [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
        { type: 'application/pdf' },
      );
    }

    return result;
  } catch (err) {
    if (err instanceof Error && err.name.startsWith('Pdf')) {
      throw err;
    }
    throw new PdfRenderError('Failed to generate PDF binary stream.', err);
  }
}

export function triggerBrowserDownload(result: PdfGenerationResult): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new PdfEnvironmentError('Browser download requires a DOM environment (window & document).');
  }
  const blob = result.blob ?? new Blob([new Uint8Array(result.bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = result.filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
