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

test('unicodeSupport classifies Tamil, Hindi, math, arrows, emoji, and currency without silent blanking', async () => {
  const { analyzeTextUnicode, canEncodeWinAnsi, deflateZlib } = await import('./unicodeSupport');
  const { encodeWinAnsiPdfString } = await import('./vectorPdfCore');

  assert.equal(canEncodeWinAnsi('Invoice #1042 — €250.00 £90 ¥500'), true);
  assert.equal(canEncodeWinAnsi('Total: ₹1,200.00'), false);

  const mixed = 'தமிழ் नमस्ते ∑ xᵢ ≤ ∞ → ← ✅ 🚀 ₹ € £ ¥';
  const info = analyzeTextUnicode(mixed);
  assert.equal(info.requiresFallback, true);
  assert.equal(info.hasEmoji, true);
  assert.ok(info.scripts.includes('tamil'), 'Must detect Tamil script');
  assert.ok(info.scripts.includes('devanagari'), 'Must detect Hindi/Devanagari script');
  assert.ok(info.scripts.includes('math'), 'Must detect mathematical operators');
  assert.ok(info.scripts.includes('arrows'), 'Must detect arrow symbols');
  assert.ok(info.scripts.includes('emoji'), 'Must detect emoji');
  assert.ok(info.scripts.includes('currency'), 'Must detect non-WinAnsi currency (₹)');

  // Last-resort WinAnsi encoder must never silently replace unknown chars with blank spaces
  const encoded = encodeWinAnsiPdfString('A வணக்கம் B');
  assert.ok(encoded.includes('?'), 'Unsupported code points must map to visible ? instead of blank space');
  assert.ok(!/^A\s+B$/.test(encoded), 'Must not turn non-WinAnsi script silently into blank spaces');

  // Zero-dependency zlib stream starts with valid 0x78 header
  const z = await deflateZlib(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
  assert.equal(z[0], 0x78);
  assert.ok(z.length > 6);
});

test('computeEnhancedPageSlices honors explicit breaks, repeating thead height reservation, orphan headings, and oversized blocks', async () => {
  const { computeEnhancedPageSlices } = await import('./imagePdfWriter');

  // Explicit break-before / page-break-before at y=600 creates a clean page break
  const withExplicit = computeEnhancedPageSlices({
    totalHeightPx: 1400,
    pageHeightPx: 1000,
    explicitBreaks: [600],
  });
  assert.equal(withExplicit.slices.length, 2);
  assert.equal(withExplicit.slices[0].endY, 600);
  assert.equal(withExplicit.slices[1].startY, 600);
  assert.equal(withExplicit.explicitBreaksApplied, 1);

  // Repeating <thead> reserves vertical space on continuation page so rows are NEVER clipped past page bottom
  const withThead = computeEnhancedPageSlices({
    totalHeightPx: 2600,
    pageHeightPx: 1000,
    repeatingHeaders: [{ tableTop: 200, tableBottom: 2500, headerHeight: 48 }],
    topHeaderPadPx: 20,
    bottomSafePadPx: 12,
  });
  assert.ok(withThead.slices.length >= 3);
  assert.equal(withThead.slices[1].repeatingHeaderIndex, 0);
  assert.equal(withThead.slices[1].reservedTopPx, 72);
  assert.ok(
    withThead.slices[1].height <= 1000 - 72,
    `Continuation slice (${withThead.slices[1].height}px) must fit cleanly below repeated thead`,
  );

  // Oversized break-inside: avoid block (>92% page height) splits intelligently instead of dropping content
  const oversized = computeEnhancedPageSlices({
    totalHeightPx: 2200,
    pageHeightPx: 1000,
    avoidBoxes: [{ top: 100, bottom: 1600 }],
  });
  assert.ok(oversized.slices.length >= 2);
  assert.ok(oversized.splitOversizedBlocks >= 1);
  assert.equal(oversized.slices[oversized.slices.length - 1].endY, 2200);

  // Orphan heading protection moves heading to next page with its following content
  const orphan = computeEnhancedPageSlices({
    totalHeightPx: 1600,
    pageHeightPx: 1000,
    headingBoxes: [{ top: 960, bottom: 990, nextTop: 1010 }],
  });
  assert.equal(orphan.orphanHeadingFixes, 1);
  assert.equal(orphan.slices[0].endY, 960);
});

test('customHtml parses multi-value @page margin shorthand and prevents double margins', async () => {
  const { analyzeCustomHtml, buildCustomHtmlDocument, detectEmbeddedPageRule, parsePageMarginShorthand } =
    await import('./customHtml');

  assert.deepEqual(parsePageMarginShorthand('12mm'), { top: 12, right: 12, bottom: 12, left: 12 });
  assert.deepEqual(parsePageMarginShorthand('10mm 20mm'), { top: 10, right: 20, bottom: 10, left: 20 });
  assert.deepEqual(parsePageMarginShorthand('0 0 0 0'), { top: 0, right: 0, bottom: 0, left: 0 });

  const rule = detectEmbeddedPageRule('@page { size: 150mm 200mm; margin: 10mm 12mm 14mm 16mm; }');
  assert.ok(rule);
  assert.equal(rule.hasExplicitMargin, true);
  assert.equal(rule.hasZeroMargin, false);
  assert.deepEqual(rule.marginMm, { top: 10, right: 12, bottom: 14, left: 16 });

  const doc = buildCustomHtmlDocument(
    '<!doctype html><html><head><style>@page { size: A4; margin: 10mm 15mm; }</style></head><body><p>Test</p></body></html>',
    DEFAULT_CONFIG,
    false,
    false,
  );
  assert.ok(doc.includes('padding: 10mm 15mm 10mm 15mm;'), 'Must apply @page margin once instead of config margin');

  const cssWarn = analyzeCustomHtml('<div style="backdrop-filter: blur(8px);">Glass</div>', DEFAULT_CONFIG);
  assert.ok(cssWarn.some((w) => w.level === 'warn' && w.message.includes('backdrop-filter')));
});

test('vectorPdfCore emits ExtGState opacity, rotated watermark Tm matrix, fixed per-page overlays, SMask images, SVG clipRect, and overflow diagnostics', async () => {
  const { buildVectorPdfBinary, parseCssColor } = await import('./vectorPdfCore');

  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const dark = parseCssColor('#0f172a')!;
  const rad = (-35 * Math.PI) / 180;
  const fakeFlate = new Uint8Array([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]);

  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 2000,
      avoidBoxes: [],
      explicitBreaks: [1000],
      repeatingHeaders: [],
      fixedOps: [
        {
          kind: 'text',
          z: 6500,
          text: 'CONFIDENTIAL',
          x: 240,
          y: 560,
          boxWidth: 320,
          fontSizePx: 54,
          fontKey: 'F2',
          color: dark,
          letterSpacingPx: 4,
          textAlign: 'center',
          opacity: 0.08,
          transform: {
            matrix: [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0],
            originX: 400,
            originY: 560,
          },
        },
      ],
      ops: [
        {
          kind: 'svg-path',
          z: 10,
          commands: [
            { cmd: 'm', x: 50, y: 50 },
            { cmd: 'l', x: 180, y: 50 },
          ],
          stroke: dark,
          strokeWidthPx: 2,
          strokeDashArrayPx: [6, 3],
          clipRect: { x: 40, y: 40, w: 150, h: 60 },
        },
        {
          kind: 'image',
          z: 20,
          x: 50,
          y: 120,
          w: 180,
          h: 28,
          rgbFlateBytes: fakeFlate,
          alphaFlateBytes: fakeFlate,
          pixelWidth: 180,
          pixelHeight: 28,
        },
        {
          kind: 'text',
          z: 30,
          text: 'OVERFLOWING RIGHT-EDGE TEXT SAMPLE',
          x: 740,
          y: 220,
          boxWidth: 260,
          fontSizePx: 14,
          fontKey: 'F1',
          color: dark,
          letterSpacingPx: 0,
          textAlign: 'left',
        },
        {
          kind: 'text',
          z: 40,
          text: 'PAGE TWO BODY',
          x: 60,
          y: 1200,
          boxWidth: 200,
          fontSizePx: 14,
          fontKey: 'F2',
          color: dark,
          letterSpacingPx: 0,
          textAlign: 'left',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    8,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.equal(pdf.pageCount, 2, 'Explicit break at y=1000 should create 2 pages');
  assert.ok(raw.includes('/ExtGState << /GS1'), 'Must register PDF 1.4 ExtGState dictionary');
  assert.ok(raw.includes('/ca 0.08 /CA 0.08'), 'Must emit exact watermark alpha opacity');
  assert.ok((raw.match(/\(CONFIDENTIAL\) Tj/g) ?? []).length === 2, 'Fixed watermark must stamp onto every page');
  assert.ok(raw.includes('/Filter /FlateDecode'), 'Must support lossless FlateDecode streams');
  assert.ok(raw.includes('/SMask '), 'Must emit alpha /SMask channel for transparent text/SVG');
  assert.ok(raw.includes('0 d '), 'Must emit stroke-dasharray operator for SVG paths');
  assert.ok(raw.includes('re W n'), 'Must emit clipRect operator');
  assert.ok(
    (pdf.diagnostics.issues ?? []).some((i) => i.severity === 'error' && i.category === 'clipping'),
    'Must report confirmed horizontal clipping error for overflowing text',
  );
  assert.equal(pdf.diagnostics.explicitBreaks, 1);
  assert.deepEqual(pdf.diagnostics.pageDimensionsMm, { width: 210, height: 297 });
});

test('computeEnhancedPageSlices moves complete totals + payment instructions block intact and reserves top margin on continuation pages', async () => {
  const { computeEnhancedPageSlices } = await import('./imagePdfWriter');
  // Simulate Nexora-like Page 1 where items fit to y=940, totals (960..1189) straddle bottom margin limit (1047),
  // and payment instructions (1209..1283) + footer (1318..1345) follow totals.
  const res = computeEnhancedPageSlices({
    totalHeightPx: 1420,
    pageHeightPx: 1123,
    topHeaderPadPx: 83,
    bottomSafePadPx: 76,
    avoidBoxes: [
      { top: 960, bottom: 991 }, // Subtotal row
      { top: 991, bottom: 1022 }, // Discount row
      { top: 1022, bottom: 1054 }, // Taxable row
      { top: 960, bottom: 1189 }, // Complete totals table
      { top: 960, bottom: 1283 }, // Totals + Payment Instructions
      { top: 960, bottom: 1345 }, // Totals + Payment Instructions + Footer
    ],
  });

  assert.equal(res.slices.length, 2, 'Should produce exactly 2 balanced pages without trailing blank page');
  assert.equal(res.slices[0].endY, 960, 'Complete totals + payment instructions must move to Page 2 without stranding Subtotal on Page 1');
  assert.equal(res.slices[1].startY, 960);
  assert.equal(res.slices[1].reservedTopPx, 83, 'Continuation page must reserve consistent @page top margin');
  assert.equal(res.slices[1].endY, 1420, 'EOF body padding must not spawn a ghost Page 3');
  assert.ok(res.preventedSplits >= 1);
});

test('vectorPdfCore exact rotated watermark bounds prevent bleeding onto previous page', async () => {
  const { buildVectorPdfBinary } = await import('./vectorPdfCore');
  const zeroMarginConfig = { ...DEFAULT_CONFIG, margins: { top: 0, right: 0, bottom: 0, left: 0 } };
  const geom = resolvePageGeometry(zeroMarginConfig);
  const dark = { r: 0.7, g: 0.7, b: 0.75, a: 1 };
  const rad = (-15 * Math.PI) / 180;
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 2200,
      avoidBoxes: [],
      explicitBreaks: [1100],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'text',
          z: 10,
          text: 'PAGE ONE TEXT',
          x: 60,
          y: 120,
          boxWidth: 160,
          fontSizePx: 14,
          fontKey: 'F1',
          color: dark,
          letterSpacingPx: 0,
          textAlign: 'left',
        },
        {
          kind: 'text',
          z: 20,
          text: 'TEST DOCUMENT',
          x: 130,
          y: 1280,
          boxWidth: 535,
          fontSizePx: 50,
          fontKey: 'F2',
          color: dark,
          letterSpacingPx: 8,
          textAlign: 'center',
          transform: {
            matrix: [Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), 0, 0],
            originX: 397,
            originY: 1260,
          },
        },
      ],
    },
    geom,
    zeroMarginConfig,
    5,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.equal(pdf.pageCount, 2);
  assert.equal(
    (raw.match(/\(TEST DOCUMENT\) Tj/g) ?? []).length,
    1,
    'Flow rotated watermark on Page 2 must render ONLY on Page 2 (no bleed onto Page 1)',
  );
});

test('customHtml parses nested @page margin boxes with counter(page)/counter(pages) and stamps dynamic page counts without mutating static HTML text', async () => {
  const { analyzeCustomHtml, detectEmbeddedPageRule } = await import('./customHtml');
  const { buildVectorPdfBinary, evaluatePageMarginContent } = await import('./vectorPdfCore');

  const html = `<!doctype html>
<html>
<head>
  <style>
    @page {
      size: A4;
      margin: 22mm 16mm 20mm;
      @bottom-center {
        content: "Page " counter(page) " of " counter(pages);
        font-size: 9px;
        color: #7b8493;
      }
      @top-right {
        content: "Ref " counter(page);
        font-size: 8px;
      }
    }
  </style>
</head>
<body>
  <div class="footer">Static Footer — Page 1</div>
</body>
</html>`;

  const rule = detectEmbeddedPageRule(html);
  assert.ok(rule, 'Must parse brace-balanced @page rule with nested margin boxes');
  assert.deepEqual(rule.marginMm, { top: 22, right: 16, bottom: 20, left: 16 });
  assert.equal(rule.marginBoxes.length, 2);
  assert.equal(rule.marginBoxes[0].position, 'bottom-center');
  assert.equal(rule.marginBoxes[0].contentTemplate, 'Page {page} of {pages}');
  assert.equal(rule.marginBoxes[1].position, 'top-right');
  assert.equal(rule.marginBoxes[1].contentTemplate, 'Ref {page}');
  assert.equal(evaluatePageMarginContent('Page {page} of {pages}', 2, 5), 'Page 2 of 5');

  const staticOnlyHtml = `<!doctype html><html><head><style>@page { size: A4; margin: 20mm; }</style></head><body><div class="footer">Demo Invoice — Page 1</div></body></html>`;
  const staticDiags = analyzeCustomHtml(staticOnlyHtml, DEFAULT_CONFIG);
  assert.ok(
    staticDiags.some((d) => d.level === 'info' && d.message.includes('Static "Page N" text')),
    'Must note static hardcoded Page N body text without rewriting it',
  );
  const dynamicDiags = analyzeCustomHtml(html, DEFAULT_CONFIG);
  assert.ok(
    dynamicDiags.some((d) => d.level === 'ok' && d.message.includes('counter(page)')),
    'Must confirm dynamic CSS page counter support',
  );

  const geom = resolvePageGeometry({ ...DEFAULT_CONFIG, margins: { top: 22, right: 16, bottom: 20, left: 16 } });
  const dark = { r: 0.1, g: 0.1, b: 0.15, a: 1 };
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 2300,
      avoidBoxes: [],
      explicitBreaks: [800, 1600],
      repeatingHeaders: [],
      pageMarginBoxes: rule.marginBoxes,
      ops: [
        {
          kind: 'text',
          z: 10,
          text: 'Static Footer — Page 1',
          x: 60,
          y: 1900,
          boxWidth: 200,
          fontSizePx: 10,
          fontKey: 'F1',
          color: dark,
          letterSpacingPx: 0,
          textAlign: 'left',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    4,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.equal(pdf.pageCount, 3);
  assert.ok(raw.includes('(Page 1 of 3) Tj'), 'Page 1 must stamp dynamic Page 1 of 3');
  assert.ok(raw.includes('(Page 2 of 3) Tj'), 'Page 2 must stamp dynamic Page 2 of 3');
  assert.ok(raw.includes('(Page 3 of 3) Tj'), 'Page 3 must stamp dynamic Page 3 of 3');
  assert.ok(raw.includes('(Ref 1) Tj') && raw.includes('(Ref 3) Tj'), 'Top-right counter must increment per page');
  assert.ok(raw.includes('(Static Footer \\227 Page 1) Tj'), 'Static HTML body text must remain verbatim and unrewritten');
});

test('computeSvgViewBoxTransform preserves original chart proportions and alignment across meet/slice/none', async () => {
  const { computeSvgViewBoxTransform } = await import('./mediaExtractor');

  const meet = computeSvgViewBoxTransform(60, 200, 673, 120, 0, 0, 700, 120, null);
  assert.equal(meet.sx, meet.sy, 'meet mode must keep uniform X/Y scaling');
  assert.ok(Math.abs(meet.sx - 673 / 700) < 1e-6);
  assert.ok(meet.oy > 200, 'meet mode must center vertically without distortion');

  const topLeft = computeSvgViewBoxTransform(0, 0, 200, 200, 0, 0, 200, 100, 'xMinYMin meet');
  assert.equal(topLeft.sx, 1);
  assert.equal(topLeft.ox, 0);
  assert.equal(topLeft.oy, 0);

  const slice = computeSvgViewBoxTransform(0, 0, 200, 200, 0, 0, 400, 200, 'xMidYMid slice');
  assert.equal(slice.sx, 1);
  assert.equal(slice.sy, 1);
  assert.equal(slice.ox, -100);

  const none = computeSvgViewBoxTransform(10, 20, 400, 100, 0, 0, 200, 100, 'none');
  assert.equal(none.sx, 2);
  assert.equal(none.sy, 1);
  assert.equal(none.ox, 10);
  assert.equal(none.oy, 20);
});

test('measurePdfTextWidth and vectorPdfCore preserve uniform letter-spacing without distorting spaced logo spans (NEX + ORA)', async () => {
  const { buildVectorPdfBinary, measurePdfTextWidth } = await import('./vectorPdfCore');

  const inkW = measurePdfTextWidth('NEX', 'F2', 20.25, 1.5, false);
  const advW = measurePdfTextWidth('NEX', 'F2', 20.25, 1.5, true);
  assert.ok(Math.abs(advW - inkW - 1.5) < 1e-6, 'Advance width must equal ink width plus one trailing Tc');

  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const navy = { r: 0.15, g: 0.24, b: 0.46, a: 1 };
  const amber = { r: 0.95, g: 0.61, b: 0.07, a: 1 };
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 1123,
      avoidBoxes: [],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'text',
          z: 10,
          text: 'NEX',
          x: 60,
          y: 100,
          boxWidth: 57,
          fontSizePx: 27,
          fontKey: 'F2',
          color: navy,
          letterSpacingPx: 2,
          textAlign: 'left',
        },
        {
          kind: 'text',
          z: 11,
          text: 'ORA',
          x: 120,
          y: 100,
          boxWidth: 62,
          fontSizePx: 27,
          fontKey: 'F2',
          color: amber,
          letterSpacingPx: 2,
          textAlign: 'left',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    3,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.ok(raw.includes('1.5 Tc'), 'Must emit exact 1.5pt Tc operator for 2px CSS letter-spacing');
  assert.ok(!raw.includes(' Tz'), 'Spaced logo spans within tolerance must stay at neutral Tz=100 for consistent tracking');
});

test('snapAdjacentInlineTextRuns eliminates phantom gaps across wider display fonts without merging spaced words or separate cells', async () => {
  const { snapAdjacentInlineTextRuns, measurePdfTextWidth } = await import('./vectorPdfCore');
  const navy = { r: 0.15, g: 0.24, b: 0.46, a: 1 };
  const amber = { r: 0.95, g: 0.61, b: 0.07, a: 1 };

  const nexAdv = measurePdfTextWidth('NEX', 'F2', 27, 2, true);
  const oraAdv = measurePdfTextWidth('ORA', 'F2', 27, 2, true);

  // Simulate a browser font wider than Type1 Helvetica-Bold by ~7px on "NEX" and ~5px on "ORA"
  const domNexW = nexAdv + 7;
  const domOraW = oraAdv + 5;
  const ops = [
    {
      kind: 'text' as const,
      z: 10,
      text: 'NEX',
      x: 60,
      y: 100,
      boxWidth: domNexW,
      fontSizePx: 27,
      fontKey: 'F2' as const,
      color: navy,
      letterSpacingPx: 2,
      textAlign: 'left' as const,
      containerLeftPx: 50,
      containerRightPx: 400,
    },
    {
      kind: 'text' as const,
      z: 11,
      text: 'ORA',
      x: 60 + domNexW,
      y: 100,
      boxWidth: domOraW,
      fontSizePx: 27,
      fontKey: 'F2' as const,
      color: amber,
      letterSpacingPx: 2,
      textAlign: 'left' as const,
      containerLeftPx: 50,
      containerRightPx: 400,
    },
    {
      kind: 'text' as const,
      z: 12,
      text: '!',
      x: 60 + domNexW + domOraW,
      y: 100,
      boxWidth: 10,
      fontSizePx: 27,
      fontKey: 'F2' as const,
      color: navy,
      letterSpacingPx: 2,
      textAlign: 'left' as const,
      containerLeftPx: 50,
      containerRightPx: 400,
    },
    // Separate table cell at the same Y — must NOT snap to preceding run
    {
      kind: 'text' as const,
      z: 13,
      text: 'COL2',
      x: 60 + domNexW + domOraW + 10,
      y: 100,
      boxWidth: 50,
      fontSizePx: 27,
      fontKey: 'F2' as const,
      color: navy,
      letterSpacingPx: 0,
      textAlign: 'left' as const,
      containerLeftPx: 250,
      containerRightPx: 500,
    },
    // Spaced sibling word — must NOT snap
    {
      kind: 'text' as const,
      z: 14,
      text: 'INC',
      x: 60 + domNexW + domOraW + 10 + 18,
      y: 100,
      boxWidth: 40,
      fontSizePx: 27,
      fontKey: 'F2' as const,
      color: navy,
      letterSpacingPx: 0,
      textAlign: 'left' as const,
      containerLeftPx: 50,
      containerRightPx: 400,
    },
  ];

  const col2OrigX = ops[3].x;
  const incOrigX = ops[4].x;
  snapAdjacentInlineTextRuns(ops);

  assert.ok(Math.abs(ops[1].x - (ops[0].x + nexAdv)) < 1e-6, 'ORA must snap directly after NEX advance width');
  assert.ok(Math.abs(ops[2].x - (ops[1].x + oraAdv)) < 1e-6, 'Third chained span (!) must snap after snapped ORA without drift');
  assert.equal(ops[3].x, col2OrigX, 'Separate cell container must not be snapped');
  assert.equal(ops[4].x, incOrigX, 'Spaced word must not be snapped');
});

test('continuation page expands text clip minimally for straddling lines without relaxing strict rect clip', async () => {
  const { buildVectorPdfBinary } = await import('./vectorPdfCore');
  const geom = resolvePageGeometry({ ...DEFAULT_CONFIG, margins: { top: 18, right: 16, bottom: 18, left: 16 } });
  const scalePxToPt = geom.widthPt / 794;
  const pageHeightPx = geom.heightPt / scalePxToPt;
  const topPadPx = (18 * (72 / 25.4)) / scalePxToPt;
  const bottomPadPx = (18 * (72 / 25.4)) / scalePxToPt;
  const firstSliceEnd = pageHeightPx - bottomPadPx;

  // Place a text line whose top sits 4px above slice.startY on Page 2, while its midY falls on Page 2
  const straddleY = firstSliceEnd + 7;
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: Math.ceil(pageHeightPx * 1.4),
      avoidBoxes: [],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'rect',
          z: 1,
          x: 40,
          y: firstSliceEnd - 4,
          w: 700,
          h: 30,
          fill: { r: 0.94, g: 0.95, b: 0.97, a: 1 },
          radii: { tl: 0, tr: 0, br: 0, bl: 0 },
        },
        {
          kind: 'text',
          z: 2,
          text: 'Continuation top line with ascenders bdhklt',
          x: 50,
          y: straddleY,
          boxWidth: 320,
          fontSizePx: 11,
          fontKey: 'F1',
          color: { r: 0.1, g: 0.1, b: 0.1, a: 1 },
          letterSpacingPx: 0,
          textAlign: 'left',
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    2,
  );

  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  const clipMatches = [...raw.matchAll(/0 ([\d.]+) [\d.]+ ([\d.]+) re W n/g)];
  const strictTopPt = geom.heightPt - topPadPx * scalePxToPt;
  const strictClip = clipMatches.find((m) => Math.abs(Number(m[1]) + Number(m[2]) - strictTopPt) < 0.25);
  const textClip = clipMatches.find((m) => Number(m[1]) + Number(m[2]) > strictTopPt + 0.5 && Number(m[1]) + Number(m[2]) < geom.heightPt - 1);
  assert.ok(strictClip, 'Page 2 must preserve strict clipTopY for non-text rect ops');
  assert.ok(textClip, 'Page 2 must emit minimally expanded text clip so top ascenders are not shaved');
});

test('unicodePdfFont builds valid blank-glyph TrueType font and ToUnicode CMap, and vectorPdfCore emits selectable Tamil/Hindi/emoji text layer', async () => {
  const {
    UnicodeTextRegistry,
    buildToUnicodeCmap,
    buildMinimalBlankTrueTypeFont,
    encodePdfUtf16BeHex,
  } = await import('./unicodePdfFont');
  const { buildVectorPdfBinary } = await import('./vectorPdfCore');

  const reg = new UnicodeTextRegistry();
  const sampleWords = ['Tamil:', 'தமிழ்', 'மொழி', 'வணக்கம்', 'हिंदी', 'नमस्ते', '₹10,000', '🚀'];
  for (const w of sampleWords) reg.registerText(w);

  const cmap = buildToUnicodeCmap(reg.entries);
  assert.ok(cmap.includes('begincmap') && cmap.includes('endcmap'), 'CMap must be framed properly');
  assert.ok(cmap.includes('<0BA4>'), 'CMap must map Tamil letter த (U+0BA4)');
  assert.ok(cmap.includes('<0928>'), 'CMap must map Hindi letter न (U+0928)');
  assert.ok(cmap.includes('<20B9>'), 'CMap must map rupee symbol ₹ (U+20B9)');
  assert.ok(cmap.includes('<D83DDE80>'), 'CMap must map supplementary emoji 🚀 as UTF-16BE surrogate pair');

  const ttf = buildMinimalBlankTrueTypeFont(reg.numGlyphs);
  const view = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
  assert.equal(view.getUint32(0, false), 0x00010000, 'SFNT magic must be TrueType 1.0');
  const numTables = view.getUint16(4, false);
  const tags: string[] = [];
  let headOff = 0;
  for (let i = 0; i < numTables; i++) {
    const dir = 12 + i * 16;
    const tag = String.fromCharCode(ttf[dir], ttf[dir + 1], ttf[dir + 2], ttf[dir + 3]);
    tags.push(tag);
    if (tag === 'head') headOff = view.getUint32(dir + 8, false);
  }
  assert.deepEqual(tags, [...tags].sort(), 'TrueType table directory tags must be sorted ASCII');
  assert.equal(view.getUint32(headOff + 12, false), 0x5f0f3cf5, 'head magicNumber must be 0x5F0F3CF5');
  let sum = 0;
  for (let i = 0; i < ttf.length; i += 4) sum = (sum + view.getUint32(i, false)) >>> 0;
  assert.equal(sum, 0xb1b0afba, 'TrueType global checksum including head.checkSumAdjustment must equal 0xB1B0AFBA');

  // Verify end-to-end PDF binary emission includes /Type0, /Identity-H, /ToUnicode, 3 Tr, and /ActualText
  const geom = resolvePageGeometry(DEFAULT_CONFIG);
  const pdf = buildVectorPdfBinary(
    {
      widthPx: 794,
      heightPx: 1123,
      avoidBoxes: [],
      repeatingHeaders: [],
      ops: [
        {
          kind: 'image',
          z: 10,
          x: 40,
          y: 120,
          w: 280,
          h: 24,
          rgbFlateBytes: new Uint8Array([0x78, 0x01, 0x01, 0x03, 0x00, 0xfc, 0xff, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01]),
          pixelWidth: 1,
          pixelHeight: 1,
          selectableRuns: [
            { text: 'Tamil:', x: 44, w: 36, baselineY: 136, fontSizePx: 12, trailingSpace: true },
            { text: 'தமிழ்', x: 84, w: 42, baselineY: 136, fontSizePx: 12, trailingSpace: true },
            { text: 'வணக்கம்', x: 130, w: 58, baselineY: 136, fontSizePx: 12, trailingSpace: false },
          ],
        },
      ],
    },
    geom,
    DEFAULT_CONFIG,
    2,
  );
  const raw = new TextDecoder('latin1').decode(pdf.bytes);
  assert.ok(raw.includes('/Subtype /Type0'), 'PDF must embed Type0 Unicode font');
  assert.ok(raw.includes('/Encoding /Identity-H'), 'PDF must use Identity-H encoding');
  assert.ok(raw.includes('/Subtype /CIDFontType2'), 'PDF must embed CIDFontType2 descendant');
  assert.ok(raw.includes('/ToUnicode '), 'PDF must attach /ToUnicode CMap');
  assert.ok(raw.includes('/FontFile2 '), 'PDF must embed valid GlyphlessFont TrueType /FontFile2');
  assert.ok(raw.includes('/CIDToGIDMap ') && !raw.includes('/CIDToGIDMap /Identity'), 'PDF must map all CIDs to real GID 1 contour via /CIDToGIDMap stream');
  assert.ok(/\/W \[1 \d+ 500\]/.test(raw), 'CIDFontType2 must declare explicit /W width array');
  assert.ok(raw.includes('3 Tr'), 'Unicode overlay must use ISO-standard invisible text rendering mode 3 Tr');
  assert.ok(!raw.includes('/ca 0 /CA 0'), 'Unicode overlay must not rely on zero-alpha ExtGState hack');
  assert.ok(
    raw.includes(`/ActualText ${encodePdfUtf16BeHex('தமிழ்')}`),
    'PDF must emit exact UTF-16BE /ActualText for Tamil word selection',
  );
  assert.ok(
    raw.includes(`/ActualText ${encodePdfUtf16BeHex('வணக்கம்')}`),
    'PDF must emit exact UTF-16BE /ActualText for வணக்கம்',
  );
});


