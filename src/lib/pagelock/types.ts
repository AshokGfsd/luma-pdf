export type LengthUnit = 'mm' | 'cm' | 'in' | 'pt' | 'px';

export type PageFormat = 'A3' | 'A4' | 'A5' | 'Letter' | 'Legal' | 'Tabloid' | 'Custom';

export type Orientation = 'portrait' | 'landscape';

export type ExportTarget = 'blob' | 'buffer' | 'uint8array' | 'base64' | 'data-url' | 'download' | 'print';

export type RuntimeEnvironment = 'universal' | 'browser' | 'node';

export type RenderEngine = 'auto' | 'native-print' | 'pdf-vector' | 'playwright';

export interface MarginBox {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type MarginsInput = number | Partial<MarginBox>;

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
  smartFit: 'none' | 'fit-width' | 'shrink-to-page';
}

export interface PdfMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string[];
  creator?: string;
}

export interface StyleConfig {
  fontFamily: 'helvetica' | 'inter' | 'georgia' | 'mono';
  accentColor: string;
  textColor: string;
  surfaceColor: string;
  borderColor: string;
  baseFontSizePt: number;
  lineHeight: number;
  paperTheme: 'light' | 'warm' | 'slate';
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
  style: StyleConfig;
  metadata: PdfMetadata;
  output: ExportTarget;
  filename: string;
  engine: RenderEngine;
  runtime: RuntimeEnvironment;
  timeoutMs: number;
}

export interface ResolvedPageGeometry {
  format: PageFormat;
  orientation: Orientation;
  unit: LengthUnit;
  widthMm: number;
  heightMm: number;
  widthPt: number;
  heightPt: number;
  widthPx: number;
  heightPx: number;
  marginMm: MarginBox;
  marginPt: MarginBox;
  marginPx: MarginBox;
  headerReserveMm: number;
  footerReserveMm: number;
  contentWidthMm: number;
  contentHeightMm: number;
  contentWidthPt: number;
  contentHeightPt: number;
  contentWidthPx: number;
  contentHeightPx: number;
  scale: number;
}

export type BlockKind =
  | 'hero'
  | 'heading'
  | 'paragraph'
  | 'callout'
  | 'kpi-row'
  | 'table'
  | 'list'
  | 'signature'
  | 'divider'
  | 'custom-html';

export interface TableRowData {
  cells: string[];
  emphasis?: boolean;
}

export interface DocumentBlock {
  id: string;
  kind: BlockKind;
  title?: string;
  subtitle?: string;
  body?: string;
  items?: string[];
  meta?: Array<{ label: string; value: string }>;
  columns?: string[];
  columnWidths?: number[];
  columnAlign?: Array<'left' | 'right' | 'center'>;
  rows?: TableRowData[];
  estimatedHeightMm: number;
  breakBefore?: boolean;
  breakInside?: 'avoid' | 'auto';
  keepWithNext?: boolean;
  badgeText?: string;
  tableId?: string;
  isContinuation?: boolean;
  continuationIndex?: number;
  htmlSnippet?: string;
}

export interface PlacedBlock {
  block: DocumentBlock;
  yMm: number;
  heightMm: number;
}

export interface PaginatedPage {
  pageNumber: number;
  totalPages: number;
  blocks: PlacedBlock[];
  usedHeightMm: number;
  availableHeightMm: number;
  fillRatio: number;
  hasHeader: boolean;
  hasFooter: boolean;
}

export type PdfDiagnosticSeverity = 'error' | 'warning' | 'unsupported' | 'undetectable';

export type PdfDiagnosticCategory =
  | 'glyph'
  | 'font'
  | 'overflow'
  | 'clipping'
  | 'svg'
  | 'image'
  | 'css'
  | 'page-break'
  | 'header-footer'
  | 'watermark';

export interface PdfDiagnosticItem {
  severity: PdfDiagnosticSeverity;
  category: PdfDiagnosticCategory;
  message: string;
  pageNumber?: number;
  details?: string;
}

export interface MissingGlyphEntry {
  char: string;
  codePoint: string;
  script: string;
  count: number;
  renderedViaFallback: boolean;
  isEmoji?: boolean;
}

export interface FontDiagnostics {
  embeddedBaseFonts: string[];
  fallbackRasterizedRuns: number;
  webFontsLoaded: string[];
  failedWebFonts: string[];
  backendNote?: string;
}

export interface PaginationDiagnostics {
  pageCount: number;
  preventedSplits: number;
  repeatedTableHeaders: number;
  orphanHeadingFixes: number;
  explicitBreaks: number;
  overflowWarnings: string[];
  averageFillPercent: number;
  pageDimensionsMm?: { width: number; height: number };
  marginsMm?: MarginBox;
  printableWidthMm?: number;
  horizontalOverflowCount?: number;
  verticalClippingCount?: number;
  splitOversizedBlocks?: number;
  issues?: PdfDiagnosticItem[];
  missingGlyphs?: MissingGlyphEntry[];
  fontStatus?: FontDiagnostics;
  unsupportedCss?: string[];
  mediaWarnings?: string[];
}

export type PageMarginBoxPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export interface PageMarginBoxRule {
  position: PageMarginBoxPosition;
  /** Content template preserving literal text plus {page}/{pages} placeholders (parsed from CSS counter(page)/counter(pages)). */
  contentTemplate: string;
  fontSizePx?: number;
  fontWeight?: number;
  fontFamily?: string;
  color?: string;
  borderRule?: boolean;
  /** When true, skips rendering this margin box on page 1 (e.g. showOnFirstPage: false). */
  skipFirstPage?: boolean;
}

export interface PaginationResult {
  geometry: ResolvedPageGeometry;
  pages: PaginatedPage[];
  diagnostics: PaginationDiagnostics;
}

export interface PdfGenerationResult {
  bytes: Uint8Array;
  byteSize: number;
  pageCount: number;
  filename: string;
  mimeType: 'application/pdf';
  geometry: ResolvedPageGeometry;
  diagnostics: PaginationDiagnostics;
  blob?: Blob;
  base64?: string;
  dataUrl?: string;
  durationMs: number;
}

export interface DocumentPreset {
  id: string;
  name: string;
  category: 'Billing' | 'Reports' | 'Career' | 'Labels' | 'Credentials';
  summary: string;
  description: string;
  tags: string[];
  configOverrides: Partial<Omit<PdfConfig, 'margins' | 'header' | 'footer' | 'pagination' | 'style' | 'metadata'>> & {
    margins?: Partial<MarginBox>;
    header?: Partial<HeaderFooterConfig>;
    footer?: Partial<HeaderFooterConfig>;
    pagination?: Partial<PaginationConfig>;
    style?: Partial<StyleConfig>;
    metadata?: Partial<PdfMetadata>;
  };
  blocks: DocumentBlock[];
}
