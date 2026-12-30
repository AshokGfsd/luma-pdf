import assert from 'node:assert/strict';
import test from 'node:test';
import { DOCUMENT_PRESETS } from '../../data/presets';
import { isPdfError, PdfConfigError, PdfValidationError } from './errors';
import { buildPrintCss, DEFAULT_CONFIG, resolvePageGeometry, toMm } from './geometry';
import { buildPrintableHtml } from './htmlExport';
import { interpolateTokens, paginateBlocks } from './pagination';
import { generatePdfBinary } from './pdfWriter';

test('converts physical units accurately to millimeters', () => {
  assert.equal(Math.round(toMm(1, 'in') * 100) / 100, 25.4);
  assert.equal(Math.round(toMm(2.54, 'cm') * 100) / 100, 25.4);
  assert.equal(Math.round(toMm(96, 'px') * 100) / 100, 25.4);
  assert.equal(Math.round(toMm(72, 'pt') * 100) / 100, 25.4);
});

test('resolves exact geometry and swaps dimensions on landscape', () => {
  const portrait = resolvePageGeometry({ ...DEFAULT_CONFIG, format: 'A4', orientation: 'portrait' });
  const landscape = resolvePageGeometry({ ...DEFAULT_CONFIG, format: 'A4', orientation: 'landscape' });

  assert.equal(portrait.widthMm, 210);
  assert.equal(portrait.heightMm, 297);
  assert.equal(landscape.widthMm, 297);
  assert.equal(landscape.heightMm, 210);
  assert.ok(portrait.contentHeightMm < portrait.heightMm);
});

test('supports custom dimensions in px and mm', () => {
  const label = resolvePageGeometry({
    ...DEFAULT_CONFIG,
    format: 'Custom',
    width: 100,
    height: 150,
    unit: 'mm',
    orientation: 'portrait',
    margins: { top: 6, right: 6, bottom: 6, left: 6 },
    header: { ...DEFAULT_CONFIG.header, enabled: false },
    footer: { ...DEFAULT_CONFIG.footer, enabled: false },
  });

  assert.equal(label.widthMm, 100);
  assert.equal(label.heightMm, 150);
  assert.equal(label.contentWidthMm, 88);
  assert.equal(label.contentHeightMm, 138);
});

test('throws typed PdfConfigError for invalid dimensions and margins', () => {
  assert.throws(
    () =>
      resolvePageGeometry({
        ...DEFAULT_CONFIG,
        format: 'Custom',
        width: 10,
        height: 10,
        unit: 'mm',
      }),
    (err: unknown) => {
      assert.equal(isPdfError(err), true);
      assert.ok(err instanceof PdfConfigError);
      assert.equal(err.code, 'INVALID_DIMENSIONS');
      return true;
    },
  );

  assert.throws(
    () =>
      resolvePageGeometry({
        ...DEFAULT_CONFIG,
        margins: { top: 150, right: 150, bottom: 150, left: 150 },
      }),
    (err: unknown) => {
      assert.ok(err instanceof PdfConfigError);
      assert.equal(err.code, 'INVALID_MARGINS');
      return true;
    },
  );
});

test('throws PdfValidationError when document has no blocks', () => {
  assert.throws(
    () => paginateBlocks([], DEFAULT_CONFIG),
    (err: unknown) => err instanceof PdfValidationError && err.code === 'VALIDATION_FAILED',
  );
});

test('repeats table headers cleanly across pages for long enterprise invoice', () => {
  const invoice = DOCUMENT_PRESETS.find((p) => p.id === 'enterprise-invoice')!;
  const config = {
    ...DEFAULT_CONFIG,
    ...invoice.configOverrides,
    margins: { ...DEFAULT_CONFIG.margins, ...invoice.configOverrides.margins },
    header: { ...DEFAULT_CONFIG.header, ...invoice.configOverrides.header },
    footer: { ...DEFAULT_CONFIG.footer, ...invoice.configOverrides.footer },
    style: { ...DEFAULT_CONFIG.style, ...invoice.configOverrides.style },
    metadata: { ...DEFAULT_CONFIG.metadata, ...invoice.configOverrides.metadata },
    pagination: { ...DEFAULT_CONFIG.pagination, ...invoice.configOverrides.pagination },
  };

  // Force tight page height via larger scale so table spans 2+ pages
  const tightConfig = {
    ...config,
    pagination: { ...config.pagination, scale: 1.15, repeatTableHeaders: true },
  };
  const result = paginateBlocks(invoice.blocks, tightConfig);
  assert.ok(result.pages.length >= 2, 'Expected invoice table to span at least 2 pages');
  assert.ok(
    result.diagnostics.repeatedTableHeaders >= 1,
    'Expected at least one repeated table header on continuation page',
  );
});

test('generates real standards-compliant PDF 1.4 binary with exact MediaBox', () => {
  const preset = DOCUMENT_PRESETS[0];
  const pdf = generatePdfBinary(preset.blocks, DEFAULT_CONFIG);
  const text = new TextDecoder('latin1').decode(pdf.bytes);

  assert.ok(text.startsWith('%PDF-1.4\n'), 'Must start with PDF 1.4 header');
  assert.ok(text.includes(`/MediaBox [0 0 ${pdf.geometry.widthPt} ${pdf.geometry.heightPt}]`));
  assert.ok(text.includes('xref'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.ok(pdf.byteSize > 1000);
  assert.ok(pdf.base64 && pdf.base64.length > 100);
  assert.ok(pdf.dataUrl?.startsWith('data:application/pdf;base64,'));
});

test('interpolates page number tokens accurately', () => {
  assert.equal(interpolateTokens('Page {{page}} of {{totalPages}}', 2, 5), 'Page 2 of 5');
});

test('generates exact @page CSS and printable HTML document', () => {
  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const css = buildPrintCss(DEFAULT_CONFIG, geom);
  assert.ok(css.includes('size: 210mm 297mm;'));
  assert.ok(css.includes('break-inside: avoid'));
  assert.ok(css.includes('thead { display: table-header-group; }'));

  const html = buildPrintableHtml(DOCUMENT_PRESETS[0].blocks, DEFAULT_CONFIG);
  assert.ok(html.includes('<!doctype html>'));
  assert.ok(html.includes('@page'));
  assert.ok(html.includes('Invoice #INV-2048'));
});

test('pdf writer emits Bezier rounded corners, clipped top bar, and real WinAnsi em-dash', () => {
  const pdf = generatePdfBinary(DOCUMENT_PRESETS[0].blocks, DEFAULT_CONFIG);
  const text = new TextDecoder('latin1').decode(pdf.bytes);
  assert.ok(text.includes(' c '), 'Must emit cubic Bezier curves for rounded corners');
  assert.ok(text.includes('W n'), 'Must clip top accent bar cleanly inside rounded corners');
  assert.ok(text.includes('\\227'), 'Must encode em-dash using WinAnsi \\227 instead of --');
  assert.ok(!text.includes('Ltd -- Annual'), 'Must never downgrade em-dash to double hyphen');
});

test('custom html preserves @page verbatim without injecting unwanted header/footer chrome', async () => {
  const {
    analyzeCustomHtml,
    buildCustomHtmlDocument,
    detectEmbeddedPageRule,
    extractHtmlParts,
    CUSTOM_HTML_STARTERS,
  } = await import('./customHtml');

  const warnings = analyzeCustomHtml('<div style="width: 1200px">Wide</div>', DEFAULT_CONFIG);
  assert.ok(warnings.some((w) => w.level === 'warn' && w.message.includes('1200px')));

  const sample = CUSTOM_HTML_STARTERS[0].html;
  const pageRule = detectEmbeddedPageRule(sample);
  assert.ok(pageRule);
  assert.equal(pageRule.hasZeroMargin, true);
  assert.equal(pageRule.sizeHint, 'A4');

  const parts = extractHtmlParts(sample);
  assert.ok(parts.styles.includes('@page'));
  assert.ok(parts.bodyHtml.includes('Your Company'));
  assert.ok(!parts.bodyHtml.includes('<body>'));

  const verbatimDoc = buildCustomHtmlDocument(sample, DEFAULT_CONFIG, false, false);
  assert.ok(verbatimDoc.includes('@page { size: A4; margin: 0; }'));
  assert.ok(verbatimDoc.includes('print-color-adjust: exact'));
  assert.ok(verbatimDoc.includes('#4f46e5'));
  assert.ok(verbatimDoc.includes('<svg'));
  assert.ok(!verbatimDoc.includes('Acme Systems'), 'Must not leak default studio header in verbatim mode');
  assert.ok(!verbatimDoc.includes('Page 1 of'), 'Must not inject fake page counter in verbatim mode');

  const chromeDoc = buildCustomHtmlDocument(sample, DEFAULT_CONFIG, false, true);
  assert.ok(chromeDoc.includes('Acme Systems'), 'Opt-in chrome mode should include configured header');
});

test('smart page slicer avoids splitting rows and prevents ghost trailing pages', async () => {
  const { computeSmartPageSlices } = await import('./imagePdfWriter');

  // 1.02x single page height stays cleanly on 1 page
  const single = computeSmartPageSlices(1145, 1123, []);
  assert.equal(single.length, 1);

  // Tiny trailing sliver (20px on 1123px page = 1.7%) absorbed without blank page
  const sliver = computeSmartPageSlices(1123 + 20, 1123, []);
  assert.equal(sliver.length, 1);

  // Snaps upward cleanly above a straddling table row
  const snapped = computeSmartPageSlices(1800, 1123, [{ top: 1090, bottom: 1160 }]);
  assert.equal(snapped.length, 2);
  assert.equal(snapped[0].endY, 1090);
  assert.equal(snapped[1].startY, 1090);
});

test('image PDF 1.4 writer embeds lossless DCTDecode stream with exact MediaBox', async () => {
  const { buildImagePdfBinary } = await import('./imagePdfWriter');
  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const pdf = buildImagePdfBinary([{ jpegBytes: fakeJpeg, pixelWidth: 794, pixelHeight: 1123 }], geom, DEFAULT_CONFIG, 12);
  const text = new TextDecoder('latin1').decode(pdf.bytes);

  assert.ok(text.startsWith('%PDF-1.4\n'));
  assert.ok(text.includes('/Subtype /Image'));
  assert.ok(text.includes('/Filter /DCTDecode'));
  assert.ok(text.includes(`/MediaBox [0 0 ${geom.widthPt} ${geom.heightPt}]`));
  assert.ok(text.includes('xref'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.equal(pdf.pageCount, 1);
});

test('vectorPdfCore parses colors, transforms skewX quads, dedupes borders, and emits selectable vector PDF', async () => {
  const {
    applyTextTransform,
    buildVectorPdfBinary,
    compositeColor,
    computeTransformedQuad,
    dedupeBorderLines,
    encodeWinAnsiPdfString,
    measurePdfTextWidth,
    parseCssColor,
    parseCssMatrix2d,
  } = await import('./vectorPdfCore');

  // Color parsing & alpha compositing
  const teal = parseCssColor('#0d9488');
  assert.ok(teal);
  const blended = compositeColor({ r: 1, g: 1, b: 1, a: 0.9 }, teal);
  assert.ok(blended.r > 0.85 && blended.g > 0.9 && blended.b > 0.9);

  // skewX(-20deg) CSS matrix transforms quad corners cleanly
  const m = parseCssMatrix2d('matrix(1, 0, -0.36397, 1, 0, 0)');
  assert.ok(m);
  const quad = computeTransformedQuad(100, 50, 6, 16, 3, 8, m);
  assert.ok(quad[0].x > quad[3].x, 'skewX(-20deg) should shift top right relative to bottom');

  // Border deduplication collapses duplicate table lines
  const deduped = dedupeBorderLines([
    { kind: 'line', z: 1, x: 50, y: 100, w: 694, h: 1, color: teal },
    { kind: 'line', z: 2, x: 50.4, y: 100.2, w: 693.5, h: 1, color: teal },
    { kind: 'line', z: 3, x: 50, y: 160, w: 694, h: 1, color: teal },
  ]);
  assert.equal(deduped.length, 2);

  // Text transform, AFM width & WinAnsi encoding
  assert.equal(applyTextTransform('Invoice Number', 'uppercase'), 'INVOICE NUMBER');
  assert.ok(measurePdfTextWidth('YOUR COMPANY', 'F2', 20, 0.5) > 60);
  assert.equal(encodeWinAnsiPdfString('Web — Design'), 'Web \\227 Design');

  // Compile pure vector PDF 1.4 scene (NO /Subtype /Image, selectable BT ... Tj ET, tiny byte size)
  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 1123,
      avoidBoxes: [],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'rect',
          z: 1,
          x: 50,
          y: 50,
          w: 694,
          h: 36,
          fill: teal,
          radii: { tl: 4, tr: 4, br: 4, bl: 4 },
        },
        {
          kind: 'quad',
          z: 2,
          points: quad,
          fill: { r: 1, g: 1, b: 1, a: 1 },
        },
        {
          kind: 'text',
          z: 10,
          text: 'SAMPLE INVOICE',
          x: 64,
          y: 74,
          boxWidth: 200,
          fontSizePx: 14,
          fontKey: 'F2',
          color: { r: 1, g: 1, b: 1, a: 1 },
          letterSpacingPx: 0.5,
          textAlign: 'left',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    5,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.ok(raw.startsWith('%PDF-1.4\n'));
  assert.ok(raw.includes('(SAMPLE INVOICE) Tj'), 'Text must be selectable PDF string operator');
  assert.ok(raw.includes(' c '), 'Rounded rect must use cubic Bezier curves');
  assert.ok(!raw.includes('/Subtype /Image'), 'Must be pure vector with zero embedded raster images');
  assert.ok(pdf.byteSize < 10_000, `Expected tiny vector PDF (<10KB), got ${pdf.byteSize} bytes`);
  assert.equal(pdf.pageCount, 1);
  assert.ok(raw.trimEnd().endsWith('%%EOF'));
});

test('mediaExtractor parses SVG path commands and vectorPdfCore embeds native SVG paths and JPEG logos alongside selectable text', async () => {
  const { parseSvgPathToCommands } = await import('./mediaExtractor');
  const { buildVectorPdfBinary, parseCssColor } = await import('./vectorPdfCore');

  const cmds = parseSvgPathToCommands('M10 10 H40 V40 C40 45 35 50 30 50 H10 Z');
  assert.equal(cmds[0].cmd, 'm');
  assert.ok(cmds.some((c) => c.cmd === 'c'));
  assert.equal(cmds[cmds.length - 1].cmd, 'h');

  const blue = parseCssColor('#006699')!;
  const white = parseCssColor('#ffffff')!;
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  const geom = resolvePageGeometry(DEFAULT_CONFIG);

  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 1123,
      avoidBoxes: [],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'rect',
          z: 1,
          x: 40,
          y: 40,
          w: 64,
          h: 64,
          fill: blue,
          radii: { tl: 32, tr: 32, br: 32, bl: 32 },
        },
        {
          kind: 'svg-path',
          z: 50,
          commands: cmds,
          fill: white,
        },
        {
          kind: 'image',
          z: 60,
          x: 56,
          y: 56,
          w: 32,
          h: 32,
          jpegBytes: fakeJpeg,
          pixelWidth: 96,
          pixelHeight: 96,
          radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        },
        {
          kind: 'text',
          z: 100,
          text: 'INVOICE',
          x: 360,
          y: 80,
          boxWidth: 120,
          fontSizePx: 24,
          fontKey: 'F2',
          color: blue,
          letterSpacingPx: 0,
          textAlign: 'center',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    3,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.ok(raw.includes('(INVOICE) Tj'), 'Text must remain selectable');
  assert.ok(raw.includes('/Subtype /Image'), 'Logo image XObject must be embedded');
  assert.ok(raw.includes('/XObject << /Im1'), 'Page resources must register Im1 XObject');
  assert.ok(raw.includes('W n'), 'Rounded logo image must clip cleanly');
  assert.ok(raw.includes('/Im1 Do'), 'Content stream must draw logo XObject');
  assert.ok(raw.trimEnd().endsWith('%%EOF'));
});
