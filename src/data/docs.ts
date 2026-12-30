export interface ApiOptionDoc {
  name: string;
  category: 'Page' | 'Margins' | 'Pagination' | 'Header & Footer' | 'Export' | 'Errors';
  type: string;
  defaultValue: string;
  description: string;
}

export const API_OPTIONS: ApiOptionDoc[] = [
  {
    name: 'page.format',
    category: 'Page',
    type: "'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid' | 'Custom'",
    defaultValue: "'A4'",
    description: 'Selects a standard ISO/ANSI sheet or enables exact custom width/height dimensions.',
  },
  {
    name: 'page.width / height',
    category: 'Page',
    type: 'number',
    defaultValue: '210 / 297',
    description: 'Exact page dimensions when format is "Custom". Validated between 35 mm and 1500×2500 mm.',
  },
  {
    name: 'page.unit',
    category: 'Page',
    type: "'mm' | 'cm' | 'in' | 'pt' | 'px'",
    defaultValue: "'mm'",
    description: 'Unit used to interpret custom dimensions and margin inputs (96 dpi px, 72 dpi pt).',
  },
  {
    name: 'page.orientation',
    category: 'Page',
    type: "'portrait' | 'landscape'",
    defaultValue: "'portrait'",
    description: 'Swaps resolved width and height cleanly without distorting content aspect ratio.',
  },
  {
    name: 'page.margins',
    category: 'Margins',
    type: 'number | { top; right; bottom; left }',
    defaultValue: '16',
    description: 'Shorthand uniform margin or per-edge box validated against available printable area.',
  },
  {
    name: 'pagination.avoidBreakInside',
    category: 'Pagination',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Applies break-inside: avoid to cards, callouts, rows, and figures so elements never slice mid-box.',
  },
  {
    name: 'pagination.repeatTableHeaders',
    category: 'Pagination',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Automatically repeats <thead> rows whenever a long table continues onto the next page.',
  },
  {
    name: 'pagination.keepHeadingsWithNext',
    category: 'Pagination',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Prevents orphaned h1–h4 headings stranded at the bottom edge of a page.',
  },
  {
    name: 'pagination.orphanThresholdMm',
    category: 'Pagination',
    type: 'number',
    defaultValue: '18',
    description: 'Minimum lookahead height reserved beneath headings before forcing a clean break.',
  },
  {
    name: 'pagination.scale',
    category: 'Pagination',
    type: 'number (0.5 – 2.0)',
    defaultValue: '1',
    description: 'Scales document content smoothly without changing the physical PDF MediaBox dimensions.',
  },
  {
    name: 'pagination.printBackgrounds',
    category: 'Pagination',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Enforces exact color rendering for dark surfaces, gradients, badges, and shaded table headers.',
  },
  {
    name: 'pagination.exactCssPage',
    category: 'Pagination',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Emits explicit @page { size: Wmm Hmm } rules matching HTML design width/height exactly.',
  },
  {
    name: 'header / footer',
    category: 'Header & Footer',
    type: 'HeaderFooterConfig | false',
    defaultValue: 'enabled',
    description: 'Running zones supporting {{page}}, {{totalPages}}, and {{date}} interpolation tokens.',
  },
  {
    name: 'header.showOnFirstPage',
    category: 'Header & Footer',
    type: 'boolean',
    defaultValue: 'true',
    description: 'Hide running headers on cover pages while reserving height accurately on subsequent pages.',
  },
  {
    name: 'output',
    category: 'Export',
    type: "'blob' | 'buffer' | 'uint8array' | 'base64' | 'data-url' | 'download' | 'print'",
    defaultValue: "'download'",
    description: 'Unified export target for browser downloads, Node.js file writes, and API streams.',
  },
  {
    name: 'engine',
    category: 'Export',
    type: "'auto' | 'native-print' | 'pdf-vector' | 'playwright'",
    defaultValue: "'auto'",
    description: 'Selects Chromium/Playwright on Node, native @page print in browsers, or zero-dep PDF 1.4.',
  },
  {
    name: 'isPdfError(err)',
    category: 'Errors',
    type: '(err: unknown) => err is PdfError',
    defaultValue: 'helper',
    description: 'Type guard for PdfConfigError, PdfValidationError, PdfEnvironmentError, and PdfRenderError.',
  },
];

export interface RecipeDoc {
  title: string;
  subtitle: string;
  code: string;
}

export const API_RECIPES: RecipeDoc[] = [
  {
    title: 'Browser React / DOM Export',
    subtitle: 'Export any HTML element with exact CSS Grid, Flexbox, and webfont fidelity.',
    code: `import { createPdf, isPdfError } from 'luma-pdf';

const pdf = createPdf({
  page: { format: 'A4', orientation: 'portrait', margins: 14 },
  pagination: {
    avoidBreakInside: true,
    repeatTableHeaders: true,
    printBackgrounds: true,
  },
  footer: { left: 'Acme Corp', right: 'Page {{page}} of {{totalPages}}' },
});

try {
  await pdf.fromElement('#invoice', { output: 'download', filename: 'invoice.pdf' });
} catch (err) {
  if (isPdfError(err)) console.error(err.code, err.suggestion);
}`,
  },
  {
    title: 'Node.js Backend Buffer Export',
    subtitle: 'Generate PDFs on the server without layout breaks and save directly to disk or S3.',
    code: `import { writeFile } from 'node:fs/promises';
import { generatePdf } from 'luma-pdf/node';

const result = await generatePdf({
  html: renderInvoiceHtml(order),
  page: { format: 'A4', margins: { top: 16, right: 14, bottom: 16, left: 14 } },
  pagination: { repeatTableHeaders: true, keepHeadingsWithNext: true },
  output: 'buffer',
});

await writeFile(\`invoices/\${order.id}.pdf\`, result.buffer);`,
  },
  {
    title: 'Custom Thermal Label Size (px / mm)',
    subtitle: 'Lock output PDF height and width to exact design dimensions with zero clipping.',
    code: `import { generatePdf } from 'luma-pdf';

const label = await generatePdf({
  html: labelMarkup,
  page: {
    format: 'Custom',
    width: 100,
    height: 150,
    unit: 'mm',
    margins: 6,
  },
  header: false,
  footer: false,
  output: 'blob',
});`,
  },
  {
    title: 'Structured Error Handling',
    subtitle: 'Handle invalid margins, empty HTML, or environment mismatches with typed codes.',
    code: `import { generatePdf, PdfConfigError, isPdfError } from 'luma-pdf';

try {
  await generatePdf({ html, page: { format: 'A4', margins: 120 } });
} catch (err) {
  if (err instanceof PdfConfigError) {
    // err.code === 'INVALID_MARGINS'
    console.warn(err.message, err.suggestion);
  } else if (isPdfError(err)) {
    console.error(err.toJSON());
  }
}`,
  },
];
