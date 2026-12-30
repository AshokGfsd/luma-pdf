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

