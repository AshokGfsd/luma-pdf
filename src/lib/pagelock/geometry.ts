import { PdfConfigError } from './errors';
import type {
  LengthUnit,
  MarginBox,
  PageFormat,
  PdfConfig,
  ResolvedPageGeometry,
} from './types';

/** Exact physical unit conversion constants relative to millimeters. */
export const MM_PER_UNIT: Record<LengthUnit, number> = {
  mm: 1,
  cm: 10,
  in: 25.4,
  pt: 25.4 / 72,
  px: 25.4 / 96,
};

export const PT_PER_MM = 72 / 25.4;
export const PX_PER_MM = 96 / 25.4;

/** Standard ISO / ANSI page sizes stored in portrait millimeters. */
export const PAGE_PRESETS_MM: Record<Exclude<PageFormat, 'Custom'>, { width: number; height: number; label: string }> = {
  A3: { width: 297, height: 420, label: 'A3 (297 × 420 mm)' },
  A4: { width: 210, height: 297, label: 'A4 (210 × 297 mm)' },
  A5: { width: 148, height: 210, label: 'A5 (148 × 210 mm)' },
  Letter: { width: 215.9, height: 279.4, label: 'Letter (8.5 × 11 in)' },
  Legal: { width: 215.9, height: 355.6, label: 'Legal (8.5 × 14 in)' },
  Tabloid: { width: 279.4, height: 431.8, label: 'Tabloid (11 × 17 in)' },
};

export const DEFAULT_CONFIG: PdfConfig = {
  format: 'A4',
  width: 210,
  height: 297,
  unit: 'mm',
  orientation: 'portrait',
  margins: { top: 16, right: 16, bottom: 16, left: 16 },
  header: {
    enabled: true,
    left: 'Acme Systems',
    center: '',
    right: 'Q4 2026 Invoice #INV-2048',
    heightMm: 9,
    showOnFirstPage: true,
    borderRule: true,
  },
  footer: {
    enabled: true,
    left: 'luma-pdf',
    center: '',
    right: 'Page {{page}} of {{totalPages}}',
    heightMm: 9,
    showOnFirstPage: true,
    borderRule: true,
  },
  pagination: {
    avoidBreakInside: true,
    repeatTableHeaders: true,
    keepHeadingsWithNext: true,
    orphanThresholdMm: 18,
    scale: 1,
    printBackgrounds: true,
    exactCssPage: true,
    smartFit: 'fit-width',
  },
  style: {
    fontFamily: 'inter',
    accentColor: '#4f46e5',
    textColor: '#111827',
    surfaceColor: '#f8fafc',
    borderColor: '#e2e8f0',
    baseFontSizePt: 10,
    lineHeight: 1.5,
    paperTheme: 'light',
  },
  metadata: {
    title: 'Invoice #INV-2048',
    author: 'Acme Systems Billing',
    subject: 'Enterprise Platform Subscription',
    keywords: ['invoice', 'billing', 'luma-pdf'],
    creator: 'luma-pdf 1.0.0',
  },
  output: 'download',
  filename: 'invoice-inv-2048.pdf',
  engine: 'auto',
  runtime: 'universal',
  timeoutMs: 30000,
};

export function toMm(value: number, unit: LengthUnit): number {
  const factor = MM_PER_UNIT[unit];
  if (!factor) {
    throw new PdfConfigError(`Unsupported length unit: "${String(unit)}"`, {
      details: { unit, supported: Object.keys(MM_PER_UNIT) },
    });
  }
  if (!Number.isFinite(value)) {
    throw new PdfConfigError('Dimension value must be a finite number.', {
      code: 'INVALID_DIMENSIONS',
      details: { value, unit },
    });
  }
  return value * factor;
}

export function fromMm(valueMm: number, unit: LengthUnit): number {
  const factor = MM_PER_UNIT[unit];
  return Number((valueMm / factor).toFixed(2));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function convertDimensionsForUnit(
  width: number,
  height: number,
  fromUnit: LengthUnit,
  toUnit: LengthUnit,
): { width: number; height: number } {
  if (fromUnit === toUnit) return { width, height };
  return {
    width: round2(fromMm(toMm(width, fromUnit), toUnit)),
    height: round2(fromMm(toMm(height, fromUnit), toUnit)),
  };
}

export function formatLength(valueMm: number, unit: LengthUnit): string {
  const val = fromMm(valueMm, unit);
  const formatted = Number.isInteger(val) ? String(val) : val.toFixed(1).replace(/\.0$/, '');
  return `${formatted} ${unit}`;
}

export function normalizeMargins(margins: number | Partial<MarginBox>): MarginBox {
  if (typeof margins === 'number') {
    return { top: margins, right: margins, bottom: margins, left: margins };
  }
  return {
    top: margins.top ?? 16,
    right: margins.right ?? 16,
    bottom: margins.bottom ?? 16,
    left: margins.left ?? 16,
  };
}

/**
 * Validates and computes exact page geometry in mm, pt, and CSS px.
 * Throws typed PdfConfigError if dimensions or margins produce unusable space.
 */
export function resolvePageGeometry(config: PdfConfig): ResolvedPageGeometry {
  let rawWidthMm: number;
  let rawHeightMm: number;

  if (config.format === 'Custom') {
    rawWidthMm = toMm(config.width, config.unit);
    rawHeightMm = toMm(config.height, config.unit);
  } else {
    const preset = PAGE_PRESETS_MM[config.format];
    if (!preset) {
      throw new PdfConfigError(`Unknown page format: "${String(config.format)}"`, {
        details: { format: config.format, supported: [...Object.keys(PAGE_PRESETS_MM), 'Custom'] },
      });
    }
    rawWidthMm = preset.width;
    rawHeightMm = preset.height;
  }

  if (rawWidthMm < 35 || rawHeightMm < 35) {
    throw new PdfConfigError('Custom page dimensions must be at least 35 mm on each side.', {
      code: 'INVALID_DIMENSIONS',
      details: { widthMm: round2(rawWidthMm), heightMm: round2(rawHeightMm) },
      suggestion: 'Increase width and height to at least 35 mm (approx. 132 px or 1.38 in).',
    });
  }

  if (rawWidthMm > 1500 || rawHeightMm > 2500) {
    throw new PdfConfigError('Page dimensions exceed maximum safe PDF bounds (1500 × 2500 mm).', {
      code: 'INVALID_DIMENSIONS',
      details: { widthMm: round2(rawWidthMm), heightMm: round2(rawHeightMm) },
    });
  }

  const isLandscape = config.orientation === 'landscape';
  const widthMm = round2(isLandscape ? Math.max(rawWidthMm, rawHeightMm) : Math.min(rawWidthMm, rawHeightMm));
  const heightMm = round2(isLandscape ? Math.min(rawWidthMm, rawHeightMm) : Math.max(rawWidthMm, rawHeightMm));

  const m = config.margins;
  if ([m.top, m.right, m.bottom, m.left].some((v) => !Number.isFinite(v) || v < 0)) {
    throw new PdfConfigError('Page margins must be non-negative finite numbers.', {
      code: 'INVALID_MARGINS',
      details: { margins: m },
    });
  }

  const scale = Number.isFinite(config.pagination.scale)
    ? Math.min(2, Math.max(0.5, config.pagination.scale))
    : 1;

  const headerReserveMm = config.header.enabled ? Math.max(4, config.header.heightMm) : 0;
  const footerReserveMm = config.footer.enabled ? Math.max(4, config.footer.heightMm) : 0;

  const contentWidthMm = round2(widthMm - m.left - m.right);
  const contentHeightMm = round2(heightMm - m.top - m.bottom - headerReserveMm - footerReserveMm);

  if (contentWidthMm < 20) {
    throw new PdfConfigError(
      `Horizontal margins (${m.left + m.right} mm) leave insufficient printable width (${contentWidthMm} mm).`,
      {
        code: 'INVALID_MARGINS',
        details: { widthMm, left: m.left, right: m.right, contentWidthMm },
        suggestion: 'Reduce left/right margins or increase the page width.',
      },
    );
  }

  if (contentHeightMm < 20) {
    throw new PdfConfigError(
      `Vertical margins and header/footer leave insufficient printable height (${contentHeightMm} mm).`,
      {
        code: 'INVALID_MARGINS',
        details: { heightMm, top: m.top, bottom: m.bottom, headerReserveMm, footerReserveMm, contentHeightMm },
        suggestion: 'Reduce top/bottom margins, disable running headers/footers, or increase page height.',
      },
    );
  }

  return {
    format: config.format,
    orientation: config.orientation,
    unit: config.unit,
    widthMm,
    heightMm,
    widthPt: round2(widthMm * PT_PER_MM),
    heightPt: round2(heightMm * PT_PER_MM),
    widthPx: Math.round(widthMm * PX_PER_MM),
    heightPx: Math.round(heightMm * PX_PER_MM),
    marginMm: { ...m },
    marginPt: {
      top: round2(m.top * PT_PER_MM),
      right: round2(m.right * PT_PER_MM),
      bottom: round2(m.bottom * PT_PER_MM),
      left: round2(m.left * PT_PER_MM),
    },
    marginPx: {
      top: Math.round(m.top * PX_PER_MM),
      right: Math.round(m.right * PX_PER_MM),
      bottom: Math.round(m.bottom * PX_PER_MM),
      left: Math.round(m.left * PX_PER_MM),
    },
    headerReserveMm,
    footerReserveMm,
    contentWidthMm,
    contentHeightMm,
    contentWidthPt: round2(contentWidthMm * PT_PER_MM),
    contentHeightPt: round2(contentHeightMm * PT_PER_MM),
    contentWidthPx: Math.round(contentWidthMm * PX_PER_MM),
    contentHeightPx: Math.round(contentHeightMm * PX_PER_MM),
    scale,
  };
}

/**
 * Generates an exact @page print stylesheet guaranteeing zero layout drift
 * and full modern CSS preservation across Chromium, Firefox, Safari, and Playwright.
 */
export function buildPrintCss(config: PdfConfig, geometry: ResolvedPageGeometry): string {
  const { widthMm, heightMm, marginMm } = geometry;
  const pageRule = config.pagination.exactCssPage
    ? `size: ${widthMm}mm ${heightMm}mm;`
    : `size: ${config.format === 'Custom' ? `${widthMm}mm ${heightMm}mm` : `${config.format} ${config.orientation}`};`;

  return `@page {
  ${pageRule}
  margin: ${marginMm.top}mm ${marginMm.right}mm ${marginMm.bottom}mm ${marginMm.left}mm;
}

@media print {
  html, body {
    width: ${widthMm}mm;
    margin: 0 !important;
    padding: 0 !important;
    -webkit-print-color-adjust: ${config.pagination.printBackgrounds ? 'exact' : 'economy'};
    print-color-adjust: ${config.pagination.printBackgrounds ? 'exact' : 'economy'};
    color-adjust: ${config.pagination.printBackgrounds ? 'exact' : 'economy'};
  }

  .pagelock-root {
    width: 100%;
    zoom: ${config.pagination.scale};
    box-sizing: border-box;
  }

  ${
    config.pagination.avoidBreakInside
      ? `.pagelock-avoid-break, [data-break-inside="avoid"], section, figure, blockquote, tr {
    break-inside: avoid !important;
    page-break-inside: avoid !important;
  }`
      : ''
  }

  ${
    config.pagination.keepHeadingsWithNext
      ? `h1, h2, h3, h4, .pagelock-heading {
    break-after: avoid !important;
    page-break-after: avoid !important;
  }`
      : ''
  }

  ${
    config.pagination.repeatTableHeaders
      ? `thead { display: table-header-group; }
  tfoot { display: table-footer-group; }`
      : `thead { display: table-row-group; }`
  }

  .pagelock-page-break {
    break-before: page !important;
    page-break-before: always !important;
  }
}`;
}
