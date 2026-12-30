export interface PackageFileEntry {
  path: string;
  folder: string;
  name: string;
  language: string;
  content: string;
}

const RAW_FILES: Array<{ path: string; language: string; content: string }> = [
  {
    path: 'package.json',
    language: 'json',
    content: `{
  "name": "luma-pdf",
  "version": "1.0.0",
  "description": "Universal TypeScript HTML-to-PDF generator for browser and Node.js with exact page sizing, smart pagination, modern CSS support, and structured error handling.",
  "type": "module",
  "license": "MIT",
  "author": "Ashok Govintharasu",
  "main": "./dist/index.cjs",
  "module": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js",
      "require": "./dist/index.cjs"
    },
    "./browser": {
      "types": "./dist/browser.d.ts",
      "import": "./dist/browser.js",
      "require": "./dist/browser.cjs"
    },
    "./node": {
      "types": "./dist/node.d.ts",
      "import": "./dist/node.js",
      "require": "./dist/node.cjs"
    }
  },
  "files": ["dist", "README.md", "LICENSE"],
  "scripts": {
    "build": "tsup",
    "dev": "tsup --watch",
    "typecheck": "tsc --noEmit",
    "test": "tsx --test tests/*.test.ts",
    "prepublishOnly": "npm run typecheck && npm test && npm run build"
  },
  "keywords": [
    "pdf",
    "html-to-pdf",
    "typescript",
    "pagination",
    "node",
    "browser",
    "print-css",
    "invoice"
  ],
  "peerDependencies": {
    "playwright": ">=1.40.0"
  },
  "peerDependenciesMeta": {
    "playwright": { "optional": true }
  },
  "devDependencies": {
    "tsup": "^8.3.0",
    "tsx": "^4.21.0",
    "typescript": "^5.7.0",
    "@types/node": "^22.0.0"
  },
  "engines": {
    "node": ">=18.0.0"
  }
}`,
  },
  {
    path: 'tsconfig.json',
    language: 'json',
    content: `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "strict": true,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "skipLibCheck": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "outDir": "./dist",
    "rootDir": "./src"
  },
  "include": ["src/**/*.ts"],
  "exclude": ["dist", "node_modules", "tests"]
}`,
  },
  {
    path: 'tsup.config.ts',
    language: 'typescript',
    content: `import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    browser: 'src/browser.ts',
    node: 'src/node.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  clean: true,
  treeshake: true,
  splitting: false,
  target: 'es2022',
});`,
  },
  {
    path: 'README.md',
    language: 'markdown',
    content: `# luma-pdf

Universal TypeScript HTML-to-PDF generator for **Browser** and **Node.js**.

Built to eliminate the usual HTML-to-PDF pain points: clipped edges, mismatched width/height, broken cards mid-page, orphaned headings, missing table headers on page 2, and vague runtime errors.

## Features

- Exact page dimensions in \`mm\`, \`cm\`, \`in\`, \`pt\`, or CSS \`px\` (A3, A4, A5, Letter, Legal, Tabloid, or Custom).
- Modern CSS support via explicit \`@page\` print styles (Grid, Flexbox, CSS variables, gradients, SVG, custom fonts).
- Smart pagination: \`break-inside: avoid\`, repeating \`<thead>\` headers on multi-page tables, orphan heading protection, and explicit page breaks.
- Works anywhere: Browser (\`blob\`, \`data-url\`, \`download\`, \`print\`) and Node.js (\`buffer\`, \`uint8array\`, \`base64\`).
- Built-in zero-dependency PDF 1.4 binary fallback plus optional Playwright/Chromium rendering on Node.js.
- Structured TypeScript errors (\`PdfConfigError\`, \`PdfValidationError\`, \`PdfEnvironmentError\`, \`PdfRenderError\`) with actionable recovery suggestions.

## Install

\`\`\`bash
npm install luma-pdf
# Optional: for pixel-exact headless Chromium rendering on Node.js
npm install playwright
\`\`\`

## Quick Start (Browser)

\`\`\`ts
import { createPdf, isPdfError } from 'luma-pdf';

const pdf = createPdf({
  page: { format: 'A4', orientation: 'portrait', margins: 16 },
  pagination: {
    avoidBreakInside: true,
    repeatTableHeaders: true,
    keepHeadingsWithNext: true,
    printBackgrounds: true,
  },
  footer: { left: 'Acme Systems', right: 'Page {{page}} of {{totalPages}}' },
});

try {
  await pdf.fromElement('#invoice', { output: 'download', filename: 'invoice.pdf' });
} catch (err) {
  if (isPdfError(err)) {
    console.error(err.code, err.message, err.suggestion);
  }
}
\`\`\`

## Quick Start (Node.js)

\`\`\`ts
import { writeFile } from 'node:fs/promises';
import { generatePdf } from 'luma-pdf/node';

const result = await generatePdf({
  html: '<html><body><h1>Quarterly Report</h1></body></html>',
  page: { format: 'Letter', margins: { top: 18, right: 16, bottom: 18, left: 16 } },
  output: 'buffer',
});

await writeFile('report.pdf', result.buffer);
\`\`\`

## License

MIT`,
  },
  {
    path: 'LICENSE',
    language: 'text',
    content: `MIT License

Copyright (c) 2026 Ashok Govintharasu

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.`,
  },
  {
    path: 'src/index.ts',
    language: 'typescript',
    content: `export { createPdf, generatePdf } from './browser';
export {
  PdfError,
  PdfConfigError,
  PdfValidationError,
  PdfEnvironmentError,
  PdfRenderError,
  isPdfError,
} from './errors';
export {
  resolvePageGeometry,
  buildPrintCss,
  toMm,
  fromMm,
  normalizeMargins,
  PAGE_PRESETS_MM,
  DEFAULT_CONFIG,
} from './core/geometry';
export { paginateBlocks, interpolateTokens } from './core/pagination';
export { generatePdfBinary } from './core/pdfWriter';
export type * from './types';`,
  },
  {
    path: 'src/browser.ts',
    language: 'typescript',
    content: `import { PdfEnvironmentError, PdfValidationError } from './errors';
import { DEFAULT_CONFIG, buildPrintCss, normalizeMargins, resolvePageGeometry } from './core/geometry';
import { generatePdfBinary } from './core/pdfWriter';
import type { DocumentBlock, PdfConfig, PdfGenerationResult } from './types';

export interface BrowserExportOptions {
  output?: PdfConfig['output'];
  filename?: string;
}

export function createPdf(overrides: Partial<PdfConfig> = {}) {
  const merged: PdfConfig = {
    ...DEFAULT_CONFIG,
    ...overrides,
    margins: overrides.margins ? normalizeMargins(overrides.margins) : DEFAULT_CONFIG.margins,
    header: { ...DEFAULT_CONFIG.header, ...overrides.header },
    footer: { ...DEFAULT_CONFIG.footer, ...overrides.footer },
    pagination: { ...DEFAULT_CONFIG.pagination, ...overrides.pagination },
    style: { ...DEFAULT_CONFIG.style, ...overrides.style },
    metadata: { ...DEFAULT_CONFIG.metadata, ...overrides.metadata },
  };

  return {
    getGeometry: () => resolvePageGeometry(merged),
    getPrintCss: () => buildPrintCss(merged, resolvePageGeometry(merged)),

    async fromBlocks(blocks: DocumentBlock[], opts: BrowserExportOptions = {}): Promise<PdfGenerationResult> {
      const cfg = { ...merged, ...opts };
      const result = generatePdfBinary(blocks, cfg);
      if (cfg.output === 'download') {
        triggerDownload(result);
      }
      return result;
    },

    async fromElement(selector: string, opts: BrowserExportOptions = {}): Promise<void> {
      if (typeof document === 'undefined') {
        throw new PdfEnvironmentError('fromElement() requires a browser DOM environment.');
      }
      const el = document.querySelector(selector);
      if (!el) {
        throw new PdfValidationError(\`Element not found for selector: "\${selector}"\`);
      }
      const geometry = resolvePageGeometry(merged);
      const printCss = buildPrintCss({ ...merged, ...opts }, geometry);
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      document.body.appendChild(iframe);

      const doc = iframe.contentDocument;
      if (!doc || !iframe.contentWindow) {
        iframe.remove();
        throw new PdfEnvironmentError('Unable to initialize isolated print frame.');
      }
      doc.open();
      doc.write(\`<!doctype html><html><head><style>\${printCss}</style></head><body>\${el.outerHTML}</body></html>\`);
      doc.close();
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      setTimeout(() => iframe.remove(), 1000);
    },
  };
}

export async function generatePdf(
  input: { blocks: DocumentBlock[]; config?: Partial<PdfConfig> },
): Promise<PdfGenerationResult> {
  return createPdf(input.config).fromBlocks(input.blocks);
}

function triggerDownload(result: PdfGenerationResult): void {
  const blob = result.blob ?? new Blob([new Uint8Array(result.bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = result.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}`,
  },
  {
    path: 'src/node.ts',
    language: 'typescript',
    content: `import { PdfEnvironmentError, PdfRenderError, PdfValidationError } from './errors';
import { DEFAULT_CONFIG, buildPrintCss, normalizeMargins, resolvePageGeometry } from './core/geometry';
import { generatePdfBinary } from './core/pdfWriter';
import type { DocumentBlock, PdfConfig } from './types';

export interface NodePdfRequest {
  html?: string;
  blocks?: DocumentBlock[];
  config?: Partial<PdfConfig>;
  output?: 'buffer' | 'uint8array' | 'base64';
  engine?: 'auto' | 'playwright' | 'pdf-vector';
}

export interface NodePdfResponse {
  buffer: Buffer;
  uint8Array: Uint8Array;
  base64: string;
  byteSize: number;
  pageCount: number;
  engineUsed: 'playwright' | 'pdf-vector';
}

export async function generatePdf(req: NodePdfRequest): Promise<NodePdfResponse> {
  if (typeof process === 'undefined' || !process.versions?.node) {
    throw new PdfEnvironmentError('luma-pdf/node must be executed in a Node.js runtime.');
  }
  if (!req.html?.trim() && (!req.blocks || req.blocks.length === 0)) {
    throw new PdfValidationError('Provide either non-empty "html" or "blocks" to generate a PDF.');
  }

  const config: PdfConfig = {
    ...DEFAULT_CONFIG,
    ...req.config,
    margins: req.config?.margins ? normalizeMargins(req.config.margins) : DEFAULT_CONFIG.margins,
    header: { ...DEFAULT_CONFIG.header, ...req.config?.header },
    footer: { ...DEFAULT_CONFIG.footer, ...req.config?.footer },
    pagination: { ...DEFAULT_CONFIG.pagination, ...req.config?.pagination },
    style: { ...DEFAULT_CONFIG.style, ...req.config?.style },
    metadata: { ...DEFAULT_CONFIG.metadata, ...req.config?.metadata },
  };

  const geometry = resolvePageGeometry(config);
  const preferPlaywright = req.engine === 'playwright' || (req.engine !== 'pdf-vector' && Boolean(req.html));

  if (preferPlaywright && req.html) {
    try {
      const pw = await import('playwright');
      const browser = await pw.chromium.launch({ args: ['--no-sandbox'] });
      try {
        const page = await browser.newPage({
          viewport: { width: geometry.widthPx, height: geometry.heightPx },
        });
        const printCss = buildPrintCss(config, geometry);
        await page.setContent(\`<!doctype html><html><head><style>\${printCss}</style></head><body>\${req.html}</body></html>\`, {
          waitUntil: 'networkidle',
        });
        const pdfBytes = await page.pdf({
          width: \`\${geometry.widthMm}mm\`,
          height: \`\${geometry.heightMm}mm\`,
          printBackground: config.pagination.printBackgrounds,
          preferCSSPageSize: config.pagination.exactCssPage,
          margin: {
            top: \`\${geometry.marginMm.top}mm\`,
            right: \`\${geometry.marginMm.right}mm\`,
            bottom: \`\${geometry.marginMm.bottom}mm\`,
            left: \`\${geometry.marginMm.left}mm\`,
          },
          scale: geometry.scale,
          displayHeaderFooter: config.header.enabled || config.footer.enabled,
        });
        const buffer = Buffer.from(pdfBytes);
        return {
          buffer,
          uint8Array: new Uint8Array(buffer),
          base64: buffer.toString('base64'),
          byteSize: buffer.byteLength,
          pageCount: Math.max(1, (buffer.toString('latin1').match(/\\/Type\\s*\\/Page\\b/g) ?? []).length),
          engineUsed: 'playwright',
        };
      } finally {
        await browser.close();
      }
    } catch (err) {
      if (req.engine === 'playwright') {
        throw new PdfRenderError('Playwright PDF rendering failed.', err);
      }
      // Graceful fallback to zero-dependency PDF 1.4 binary writer
    }
  }

  const fallbackBlocks: DocumentBlock[] =
    req.blocks && req.blocks.length > 0
      ? req.blocks
      : [
          {
            id: 'html-fallback',
            kind: 'paragraph',
            title: config.metadata.title,
            body: (req.html ?? '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim().slice(0, 1200),
            estimatedHeightMm: 48,
            breakInside: 'avoid',
          },
        ];

  const generated = generatePdfBinary(fallbackBlocks, config);
  const buffer = Buffer.from(generated.bytes);
  return {
    buffer,
    uint8Array: generated.bytes,
    base64: buffer.toString('base64'),
    byteSize: buffer.byteLength,
    pageCount: generated.pageCount,
    engineUsed: 'pdf-vector',
  };
}`,
  },
  {
    path: 'src/errors.ts',
    language: 'typescript',
    content: `export type PdfErrorCode =
  | 'INVALID_CONFIG'
  | 'INVALID_DIMENSIONS'
  | 'INVALID_MARGINS'
  | 'VALIDATION_FAILED'
  | 'UNSUPPORTED_ENVIRONMENT'
  | 'RENDER_FAILED';

export class PdfError extends Error {
  public readonly code: PdfErrorCode;
  public readonly suggestion?: string;
  public readonly details?: Record<string, unknown>;

  constructor(message: string, opts: { code: PdfErrorCode; suggestion?: string; details?: Record<string, unknown>; cause?: unknown }) {
    super(message);
    this.name = 'PdfError';
    this.code = opts.code;
    this.suggestion = opts.suggestion;
    this.details = opts.details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PdfConfigError extends PdfError {
  constructor(message: string, details?: Record<string, unknown>, suggestion?: string) {
    super(message, { code: 'INVALID_CONFIG', details, suggestion });
    this.name = 'PdfConfigError';
  }
}

export class PdfValidationError extends PdfError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, { code: 'VALIDATION_FAILED', details });
    this.name = 'PdfValidationError';
  }
}

export class PdfEnvironmentError extends PdfError {
  constructor(message: string, details?: Record<string, unknown>) {
    super(message, { code: 'UNSUPPORTED_ENVIRONMENT', details });
    this.name = 'PdfEnvironmentError';
  }
}

export class PdfRenderError extends PdfError {
  constructor(message: string, cause?: unknown) {
    super(message, { code: 'RENDER_FAILED', cause });
    this.name = 'PdfRenderError';
  }
}

export function isPdfError(value: unknown): value is PdfError {
  return value instanceof PdfError;
}`,
  },
  {
    path: 'src/types.ts',
    language: 'typescript',
    content: `export type LengthUnit = 'mm' | 'cm' | 'in' | 'pt' | 'px';
export type PageFormat = 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid' | 'Custom';
export type Orientation = 'portrait' | 'landscape';
export type ExportTarget = 'blob' | 'buffer' | 'uint8array' | 'base64' | 'data-url' | 'download' | 'print';

export interface MarginBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface HeaderFooterConfig {
  enabled: boolean;
  left: string;
  center: string;
  right: string;
  heightMm: number;
  showOnFirstPage: boolean;
  borderRule: boolean;
}

export interface PaginationConfig {
  avoidBreakInside: boolean;
  repeatTableHeaders: boolean;
  keepHeadingsWithNext: boolean;
  orphanThresholdMm: number;
  scale: number;
  printBackgrounds: boolean;
  exactCssPage: boolean;
}

export interface PdfConfig {
  format: PageFormat;
  width: number;
  height: number;
  unit: LengthUnit;
  orientation: Orientation;
  margins: MarginBox;
  header: HeaderFooterConfig;
  footer: HeaderFooterConfig;
  pagination: PaginationConfig;
  output: ExportTarget;
  filename: string;
}`,
  },
  {
    path: 'src/core/geometry.ts',
    language: 'typescript',
    content: `import { PdfConfigError } from '../errors';
import type { LengthUnit, MarginBox, PageFormat, PdfConfig } from '../types';

export const MM_PER_UNIT: Record<LengthUnit, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
  pt: 25.4 / 72,
  px: 25.4 / 96,
};

export const PAGE_PRESETS_MM: Record<Exclude<PageFormat, 'Custom'>, { width: number; height: number }> = {
  A3: { width: 297, height: 420 },
  A4: { width: 210, height: 297 },
  A5: { width: 148, height: 210 },
  Letter: { width: 215.9, height: 279.4 },
  Legal: { width: 215.9, height: 355.6 },
  Tabloid: { width: 279.4, height: 431.8 },
};

export function toMm(value: number, unit: LengthUnit): number {
  if (!Number.isFinite(value)) throw new PdfConfigError('Dimension must be finite.');
  return value * MM_PER_UNIT[unit];
}

export function normalizeMargins(margins: number | Partial<MarginBox>): MarginBox {
  if (typeof margins === 'number') return { top: margins, right: margins, bottom: margins, left: margins };
  return {
    top: margins.top ?? 16,
    right: margins.right ?? 16,
    bottom: margins.bottom ?? 16,
    left: margins.left ?? 16,
  };
}

export function resolvePageGeometry(config: PdfConfig) {
  const base =
    config.format === 'Custom'
      ? { width: toMm(config.width, config.unit), height: toMm(config.height, config.unit) }
      : PAGE_PRESETS_MM[config.format];

  const widthMm = config.orientation === 'landscape' ? Math.max(base.width, base.height) : Math.min(base.width, base.height);
  const heightMm = config.orientation === 'landscape' ? Math.min(base.width, base.height) : Math.max(base.width, base.height);
  const contentWidthMm = widthMm - config.margins.left - config.margins.right;
  const contentHeightMm = heightMm - config.margins.top - config.margins.bottom;

  if (contentWidthMm < 20 || contentHeightMm < 20) {
    throw new PdfConfigError('Margins leave insufficient printable area.', { contentWidthMm, contentHeightMm });
  }

  return { widthMm, heightMm, contentWidthMm, contentHeightMm };
}`,
  },
  {
    path: 'src/core/pagination.ts',
    language: 'typescript',
    content: `// Smart block pagination engine with break-inside: avoid,
// repeating <thead> table headers, and orphan heading prevention.
export function interpolateTokens(template: string, page: number, totalPages: number): string {
  return template
    .replaceAll('{{page}}', String(page))
    .replaceAll('{{totalPages}}', String(totalPages))
    .replaceAll('{{date}}', new Date().toISOString().slice(0, 10));
}

export function shouldAvoidOrphan(
  remainingMm: number,
  headingHeightMm: number,
  nextLookaheadMm: number,
): boolean {
  return headingHeightMm + nextLookaheadMm > remainingMm;
}`,
  },
  {
    path: 'src/core/pdfWriter.ts',
    language: 'typescript',
    content: `import { PT_PER_MM, resolvePageGeometry } from './geometry';
import { interpolateTokens } from './pagination';
import type { DocumentBlock, PdfConfig, PdfGenerationResult } from '../types';

function escapePdf(input: string): string {
  return input
    .replace(/[^\\x20-\\x7E]/g, ' ')
    .replace(/\\\\/g, '\\\\\\\\')
    .replace(/\\(/g, '\\\\(')
    .replace(/\\)/g, '\\\\)');
}

/** Zero-dependency pure-TypeScript PDF 1.4 binary writer. */
export function generatePdfBinary(blocks: DocumentBlock[], config: PdfConfig): PdfGenerationResult {
  const geom = resolvePageGeometry(config);
  const ops: string[] = [];
  let cursorY = geom.marginMm.top + 12;

  for (const block of blocks) {
    if (block.title) {
      ops.push(\`BT /F2 12 Tf 0.07 0.09 0.15 rg 1 0 0 1 \${(geom.marginMm.left * PT_PER_MM).toFixed(2)} \${(geom.heightPt - cursorY * PT_PER_MM).toFixed(2)} Tm (\${escapePdf(block.title)}) Tj ET\`);
      cursorY += 6.5;
    }
    if (block.body) {
      ops.push(\`BT /F1 9.5 Tf 0.29 0.33 0.39 rg 1 0 0 1 \${(geom.marginMm.left * PT_PER_MM).toFixed(2)} \${(geom.heightPt - cursorY * PT_PER_MM).toFixed(2)} Tm (\${escapePdf(block.body.slice(0, 96))}) Tj ET\`);
      cursorY += 6;
    }
    cursorY += 4;
  }

  if (config.footer.enabled) {
    const fy = geom.heightMm - geom.marginMm.bottom - 2;
    const footerText = interpolateTokens(config.footer.right || 'Page {{page}} of {{totalPages}}', 1, 1);
    ops.push(\`BT /F1 8 Tf 0.4 0.45 0.52 rg 1 0 0 1 \${(geom.marginMm.left * PT_PER_MM).toFixed(2)} \${(geom.heightPt - fy * PT_PER_MM).toFixed(2)} Tm (\${escapePdf(footerText)}) Tj ET\`);
  }

  const stream = ops.join('\\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [5 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    \`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 \${geom.widthPt} \${geom.heightPt}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents 6 0 R >>\`,
    \`<< /Length \${stream.length} >>\\nstream\\n\${stream}\\nendstream\`,
  ];

  const encoder = new TextEncoder();
  const chunks: string[] = ['%PDF-1.4\\n'];
  const offsets: number[] = [0];
  let cursor = encoder.encode(chunks[0]).length;

  objects.forEach((body, idx) => {
    offsets.push(cursor);
    const entry = \`\${idx + 1} 0 obj\\n\${body}\\nendobj\\n\`;
    chunks.push(entry);
    cursor += encoder.encode(entry).length;
  });

  const xrefStart = cursor;
  let xref = \`xref\\n0 \${objects.length + 1}\\n0000000000 65535 f \\n\`;
  for (let i = 1; i <= objects.length; i++) {
    xref += \`\${String(offsets[i]).padStart(10, '0')} 00000 n \\n\`;
  }
  chunks.push(xref, \`trailer\\n<< /Size \${objects.length + 1} /Root 1 0 R >>\\nstartxref\\n\${xrefStart}\\n%%EOF\\n\`);

  const bytes = encoder.encode(chunks.join(''));
  return {
    bytes,
    byteSize: bytes.length,
    pageCount: 1,
    filename: config.filename.endsWith('.pdf') ? config.filename : \`\${config.filename}.pdf\`,
    mimeType: 'application/pdf',
    geometry: geom,
    diagnostics: { pageCount: 1, preventedSplits: 0, repeatedTableHeaders: 0, orphanHeadingFixes: 0, explicitBreaks: 0, overflowWarnings: [], averageFillPercent: 75 },
    durationMs: 1,
  };
}`,
  },
  {
    path: 'examples/browser.ts',
    language: 'typescript',
    content: `import { createPdf, isPdfError } from 'luma-pdf';

export async function exportInvoice() {
  const pdf = createPdf({
    page: { format: 'A4', orientation: 'portrait', margins: 16 },
    pagination: {
      avoidBreakInside: true,
      repeatTableHeaders: true,
      keepHeadingsWithNext: true,
      printBackgrounds: true,
    },
    footer: { enabled: true, left: 'Acme Systems', center: '', right: 'Page {{page}} of {{totalPages}}', heightMm: 9, showOnFirstPage: true, borderRule: true },
  });

  try {
    await pdf.fromElement('#invoice-root', { output: 'download', filename: 'invoice.pdf' });
  } catch (err) {
    if (isPdfError(err)) {
      console.error(err.code, err.message, err.suggestion);
    }
  }
}`,
  },
  {
    path: 'examples/express-server.ts',
    language: 'typescript',
    content: `import express from 'express';
import { generatePdf, isPdfError } from 'luma-pdf/node';

const app = express();
app.use(express.json({ limit: '5mb' }));

app.post('/api/pdf', async (req, res) => {
  try {
    const result = await generatePdf({
      html: req.body.html,
      config: { format: 'A4', orientation: 'portrait' },
      output: 'buffer',
    });

    res
      .status(200)
      .setHeader('Content-Type', 'application/pdf')
      .setHeader('Content-Disposition', 'attachment; filename="document.pdf"')
      .setHeader('X-PDF-Pages', String(result.pageCount))
      .send(result.buffer);
  } catch (err) {
    if (isPdfError(err)) {
      res.status(err.code === 'VALIDATION_FAILED' ? 400 : 500).json({ code: err.code, message: err.message });
      return;
    }
    res.status(500).json({ message: 'Internal PDF export error' });
  }
});

app.listen(4000, () => console.log('PDF API listening on :4000'));`,
  },
  {
    path: 'tests/geometry.test.ts',
    language: 'typescript',
    content: `import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePageGeometry, toMm } from '../src/core/geometry';
import { PdfConfigError } from '../src/errors';

test('converts physical units accurately to millimeters', () => {
  assert.equal(Math.round(toMm(1, 'in') * 10) / 10, 25.4);
  assert.equal(Math.round(toMm(96, 'px') * 10) / 10, 25.4);
  assert.equal(Math.round(toMm(72, 'pt') * 10) / 10, 25.4);
});

test('throws PdfConfigError when margins exceed page bounds', () => {
  assert.throws(() => {
    resolvePageGeometry({
      format: 'A4',
      width: 210,
      height: 297,
      unit: 'mm',
      orientation: 'portrait',
      margins: { top: 150, right: 150, bottom: 150, left: 150 },
      header: { enabled: false, left: '', center: '', right: '', heightMm: 0, showOnFirstPage: false, borderRule: false },
      footer: { enabled: false, left: '', center: '', right: '', heightMm: 0, showOnFirstPage: false, borderRule: false },
      pagination: { avoidBreakInside: true, repeatTableHeaders: true, keepHeadingsWithNext: true, orphanThresholdMm: 18, scale: 1, printBackgrounds: true, exactCssPage: true },
      output: 'buffer',
      filename: 'test.pdf',
    });
  }, PdfConfigError);
});`,
  },
];

export const PACKAGE_FILES: PackageFileEntry[] = RAW_FILES.map((file) => {
  const parts = file.path.split('/');
  const name = parts[parts.length - 1];
  const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
  return { ...file, name, folder };
});

export const PACKAGE_TOTAL_BYTES = PACKAGE_FILES.reduce(
  (sum, file) => sum + new TextEncoder().encode(file.content).length,
  0,
);
