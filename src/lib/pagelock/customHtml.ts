import { PdfEnvironmentError, PdfValidationError } from './errors';
import { buildPrintCss, resolvePageGeometry } from './geometry';
import { interpolateTokens } from './pagination';
import type { PageMarginBoxPosition, PageMarginBoxRule, PdfConfig, PdfGenerationResult } from './types';
import { renderHtmlToVectorPdf } from './vectorHtmlPdf';

export interface HtmlStarterSnippet {
  id: string;
  label: string;
  html: string;
}

export const CUSTOM_HTML_STARTERS: HtmlStarterSnippet[] = [
  {
    id: 'sample-invoice',
    label: 'Sample Invoice',
    html: `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <style>
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body {
      font-family: 'Plus Jakarta Sans', 'Arial', sans-serif;
      color: #0f172a;
      font-size: 11px;
      line-height: 1.5;
      margin: 0;
      padding: 0;
      background: #ffffff;
    }
    table { width: 100%; border-collapse: collapse; }
    table thead { display: table-header-group; }
    table tr { page-break-inside: avoid; break-inside: avoid; }
    .sheet { padding: 48px 52px; min-height: 297mm; position: relative; }
    .accent-bar { height: 4px; background: #4f46e5; border-radius: 999px; margin-bottom: 36px; }
    .muted { color: #64748b; }
    .label { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; margin-bottom: 6px; }
    .meta-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px 18px; }
    .items th {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #475569;
      padding: 11px 12px;
      border-top: 1px solid #cbd5e1;
      border-bottom: 1px solid #cbd5e1;
      background: #f8fafc;
    }
    .items td {
      padding: 14px 12px;
      font-size: 11.5px;
      color: #1e293b;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="accent-bar"></div>

    <!-- Header -->
    <table style="margin-bottom:32px;">
      <tr>
        <td style="vertical-align:top;width:58%;">
          <div style="display:flex;align-items:center;gap:12px;">
            <svg width="36" height="36" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect width="36" height="36" rx="9" fill="#4f46e5"/>
              <rect x="9" y="9" width="8" height="18" rx="2" fill="#ffffff"/>
              <rect x="20" y="15" width="7" height="12" rx="2" fill="#c7d2fe"/>
            </svg>
            <div>
              <div style="font-size:17px;font-weight:800;letter-spacing:-0.02em;color:#0f172a;">Your Company</div>
              <div class="muted" style="font-size:10.5px;">billing@example.com · example.com</div>
            </div>
          </div>
        </td>
        <td style="vertical-align:top;text-align:right;width:42%;">
          <div style="font-size:26px;font-weight:800;letter-spacing:-0.03em;color:#0f172a;line-height:1;">INVOICE</div>
          <div style="margin-top:8px;font-size:12px;font-weight:700;color:#4f46e5;">#INV-0001</div>
          <div class="muted" style="margin-top:4px;font-size:10.5px;">Issued: MM/DD/YYYY · Due: MM/DD/YYYY</div>
        </td>
      </tr>
    </table>

    <!-- Parties & Reference -->
    <table style="margin-bottom:30px;border-spacing:0;">
      <tr>
        <td style="width:48%;padding:0;vertical-align:top;">
          <div class="meta-card">
            <div class="label">Bill To</div>
            <div style="font-size:13.5px;font-weight:700;color:#0f172a;">Client Name</div>
            <div class="muted" style="margin-top:2px;">123 Market Street, Suite 400</div>
            <div class="muted">client@example.com</div>
          </div>
        </td>
        <td style="width:4%;"></td>
        <td style="width:48%;padding:0;vertical-align:top;">
          <div class="meta-card">
            <div class="label">Project Reference</div>
            <div style="font-size:13.5px;font-weight:700;color:#0f172a;">Project Title</div>
            <div class="muted" style="margin-top:2px;">PO Reference: PO-00000</div>
            <div class="muted">Terms: Net 14</div>
          </div>
        </td>
      </tr>
    </table>

    <!-- Line Items -->
    <table class="items" style="margin-bottom:26px;">
      <thead>
        <tr>
          <th style="text-align:left;width:52%;">Item Description</th>
          <th style="text-align:center;width:12%;">Qty</th>
          <th style="text-align:right;width:18%;">Rate</th>
          <th style="text-align:right;width:18%;">Amount</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>
            <div style="font-weight:700;color:#0f172a;">Design &amp; Discovery</div>
            <div class="muted" style="font-size:10px;margin-top:3px;">Wireframes, layout system, and prototype review</div>
          </td>
          <td style="text-align:center;">1</td>
          <td style="text-align:right;white-space:nowrap;">$1,200.00</td>
          <td style="text-align:right;font-weight:700;white-space:nowrap;">$1,200.00</td>
        </tr>
        <tr>
          <td>
            <div style="font-weight:700;color:#0f172a;">Frontend Development</div>
            <div class="muted" style="font-size:10px;margin-top:3px;">Responsive implementation and component library</div>
          </td>
          <td style="text-align:center;">16</td>
          <td style="text-align:right;white-space:nowrap;">$85.00</td>
          <td style="text-align:right;font-weight:700;white-space:nowrap;">$1,360.00</td>
        </tr>
        <tr>
          <td>
            <div style="font-weight:700;color:#0f172a;">QA &amp; Deployment</div>
            <div class="muted" style="font-size:10px;margin-top:3px;">Cross-browser testing and production release</div>
          </td>
          <td style="text-align:center;">1</td>
          <td style="text-align:right;white-space:nowrap;">$440.00</td>
          <td style="text-align:right;font-weight:700;white-space:nowrap;">$440.00</td>
        </tr>
      </tbody>
    </table>

    <!-- Summary -->
    <table style="page-break-inside:avoid;margin-bottom:32px;">
      <tr>
        <td style="width:54%;vertical-align:top;padding-right:24px;">
          <div class="label">Payment Details</div>
          <div style="color:#334155;font-size:10.5px;line-height:1.6;">
            Bank Transfer · Account Name: Your Company<br>
            Account No: 0000-0000-0000 · Routing: 000000000<br>
            Please include <strong>#INV-0001</strong> in the payment reference.
          </div>
        </td>
        <td style="width:46%;vertical-align:top;">
          <table style="font-size:11px;color:#475569;">
            <tr>
              <td style="padding:6px 0;">Subtotal</td>
              <td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;">$3,000.00</td>
            </tr>
            <tr>
              <td style="padding:6px 0;border-bottom:1px solid #e2e8f0;">Tax (10%)</td>
              <td style="padding:6px 0;text-align:right;font-weight:600;color:#0f172a;border-bottom:1px solid #e2e8f0;">$300.00</td>
            </tr>
          </table>
          <table style="margin-top:10px;background:#0f172a;color:#ffffff;border-radius:8px;">
            <tr>
              <td style="padding:12px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;">Total Due</td>
              <td style="padding:12px 16px;font-size:15px;font-weight:800;text-align:right;white-space:nowrap;">$3,300.00</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- Footer Note -->
    <div style="border-top:1px solid #e2e8f0;padding-top:16px;color:#64748b;font-size:10px;">
      <strong style="color:#334155;">Notes:</strong> Replace this placeholder HTML with your own template, CSS, inline SVGs, or logos to preview and export a vector PDF.
    </div>
  </div>
</body>
</html>`,
  },
  {
    id: 'css-grid-report',
    label: 'Grid Report',
    html: `<style>
  .hero { background: #0f172a; color: #f8fafc; border-radius: 12px; padding: 24px; margin-bottom: 16px; }
  .hero h1 { margin: 0 0 6px; font-size: 22px; }
  .hero p { margin: 0; font-size: 12px; color: #cbd5e1; }
  .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 16px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; background: #ffffff; }
  .kpi span { font-size: 10px; color: #64748b; display: block; }
  .kpi strong { font-size: 20px; color: #0f172a; display: block; margin-top: 4px; }
  .card { border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 12px; background: #f8fafc; }
  .card h2 { margin: 0 0 6px; font-size: 14px; color: #0f172a; }
  .card p { margin: 0; font-size: 12px; color: #475569; line-height: 1.55; }
</style>

<div class="hero pagelock-avoid-break">
  <h1>Q4 Reliability Summary</h1>
  <p>Modern CSS Grid, dark card backgrounds, and crisp typography locked to your page width.</p>
</div>

<div class="grid3 pagelock-avoid-break">
  <div class="kpi"><span>Documents Exported</span><strong>4.8M</strong></div>
  <div class="kpi"><span>Layout Break Rate</span><strong>0.00%</strong></div>
  <div class="kpi"><span>Median Render Time</span><strong>64 ms</strong></div>
</div>

<div class="card pagelock-avoid-break">
  <h2>01. Exact Page Sizing</h2>
  <p>Every exported document emits an explicit @page size rule derived from your selected unit (mm, cm, in, pt, or px) so nothing stretches or clips across browsers.</p>
</div>`,
  },
  {
    id: 'blank-starter',
    label: 'Blank HTML',
    html: `<style>
  .box {
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    padding: 20px;
    background: #f8fafc;
  }
  h1 { margin: 0 0 8px; font-size: 20px; color: #111827; }
  p { margin: 0; font-size: 12px; color: #4b5563; line-height: 1.6; }
</style>

<div class="box pagelock-avoid-break">
  <h1>Paste your own HTML here</h1>
  <p>Supports Flexbox, CSS Grid, gradients, rounded borders, SVG graphics, tables, and exact @page rules verbatim.</p>
</div>`,
  },
];

export interface DetectedPageRule {
  raw: string;
  hasZeroMargin: boolean;
  hasExplicitMargin: boolean;
  marginMm: { top: number; right: number; bottom: number; left: number } | null;
  sizeHint: string | null;
  marginBoxes: PageMarginBoxRule[];
}

function parseCssLengthToMm(token: string): number | null {
  const t = token.trim().toLowerCase();
  if (t === '0') return 0;
  const m = t.match(/^(-?[\d.]+)(mm|cm|in|pt|px)$/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!Number.isFinite(v)) return null;
  switch (m[2]) {
    case 'mm':
      return v;
    case 'cm':
      return v * 10;
    case 'in':
      return v * 25.4;
    case 'pt':
      return (v * 25.4) / 72;
    case 'px':
      return (v * 25.4) / 96;
    default:
      return null;
  }
}

function parseCssLengthToPx(token: string): number | undefined {
  const t = token.trim().toLowerCase();
  const m = t.match(/^([\d.]+)(px|pt|mm|cm|in)$/);
  if (!m) return undefined;
  const v = Number(m[1]);
  if (!Number.isFinite(v) || v <= 0) return undefined;
  switch (m[2]) {
    case 'px':
      return v;
    case 'pt':
      return (v * 96) / 72;
    case 'mm':
      return (v * 96) / 25.4;
    case 'cm':
      return (v * 960) / 25.4;
    case 'in':
      return v * 96;
    default:
      return undefined;
  }
}

export function parsePageMarginShorthand(rawMargin: string): { top: number; right: number; bottom: number; left: number } | null {
  const parts = rawMargin.trim().split(/\s+/).map(parseCssLengthToMm);
  if (!parts.length || parts.some((p) => p === null)) return null;
  const nums = parts as number[];
  if (nums.length === 1) return { top: nums[0], right: nums[0], bottom: nums[0], left: nums[0] };
  if (nums.length === 2) return { top: nums[0], right: nums[1], bottom: nums[0], left: nums[1] };
  if (nums.length === 3) return { top: nums[0], right: nums[1], bottom: nums[2], left: nums[1] };
  return { top: nums[0], right: nums[1], bottom: nums[2], left: nums[3] };
}

/** Parses CSS content expression like `"Page " counter(page) " of " counter(pages)` into `{page}`/`{pages}` template. */
function parseCssCounterContent(rawExpr: string): string {
  const tokenRe = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|counter\(\s*(page|pages)(?:\s*,\s*[a-z-]+)?\s*\)/gi;
  let out = '';
  let matched = false;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(rawExpr)) !== null) {
    matched = true;
    if (m[1] !== undefined) {
      out += m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else if (m[2] !== undefined) {
      out += m[2].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
    } else if (m[3] !== undefined) {
      out += m[3].toLowerCase() === 'pages' ? '{pages}' : '{page}';
    }
  }
  return matched ? out : '';
}

const VALID_MARGIN_POSITIONS: ReadonlySet<string> = new Set([
  'top-left',
  'top-center',
  'top-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]);

/** Extracts nested @top- and @bottom- margin-box rules from inside a brace-balanced @page body. */
export function parsePageMarginBoxes(atPageInner: string): {
  boxes: PageMarginBoxRule[];
  topLevelDeclarations: string;
} {
  const boxes: PageMarginBoxRule[] = [];
  const boxRe = /@(top-left|top-center|top-right|bottom-left|bottom-center|bottom-right)\s*\{([^}]*)\}/gi;
  const topLevelDeclarations = atPageInner.replace(boxRe, '');
  let m: RegExpExecArray | null;
  while ((m = boxRe.exec(atPageInner)) !== null) {
    const pos = m[1].toLowerCase();
    if (!VALID_MARGIN_POSITIONS.has(pos)) continue;
    const decls = m[2];
    const contentMatch = decls.match(/content\s*:\s*([^;]+)/i);
    if (!contentMatch) continue;
    const contentTemplate = parseCssCounterContent(contentMatch[1].trim());
    if (!contentTemplate) continue;
    const fontSizeMatch = decls.match(/font-size\s*:\s*([^;]+)/i);
    const colorMatch = decls.match(/color\s*:\s*([^;]+)/i);
    const fontWeightMatch = decls.match(/font-weight\s*:\s*([^;]+)/i);
    const fontFamilyMatch = decls.match(/font-family\s*:\s*([^;]+)/i);
    const hasBorderRule = /border-(?:top|bottom)\s*:/i.test(decls);

    const parsedWeight = fontWeightMatch
      ? fontWeightMatch[1].trim().toLowerCase() === 'bold'
        ? 700
        : parseInt(fontWeightMatch[1].trim(), 10) || undefined
      : undefined;

    boxes.push({
      position: pos as PageMarginBoxPosition,
      contentTemplate,
      fontSizePx: fontSizeMatch ? parseCssLengthToPx(fontSizeMatch[1]) : undefined,
      color: colorMatch ? colorMatch[1].trim() : undefined,
      fontWeight: parsedWeight,
      fontFamily: fontFamilyMatch ? fontFamilyMatch[1].trim() : undefined,
      borderRule: hasBorderRule,
    });
  }
  return { boxes, topLevelDeclarations };
}

/** Finds a brace-balanced `@page { ... }` block (safely handling nested margin boxes). */
function findAtPageBlock(css: string): { full: string; inner: string; start: number; end: number } | null {
  const startMatch = css.match(/@page\s*\{/i);
  if (!startMatch || startMatch.index === undefined) return null;
  const openIdx = startMatch.index + startMatch[0].length - 1;
  let depth = 0;
  for (let i = openIdx; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          full: css.slice(startMatch.index, i + 1),
          inner: css.slice(openIdx + 1, i),
          start: startMatch.index,
          end: i + 1,
        };
      }
    }
  }
  return null;
}

export function isFullHtmlDocument(rawHtml: string): boolean {
  return /<html\b|<!doctype\s+html/i.test(rawHtml);
}

/** Extracts any explicit @page { ... } rule (including nested margin boxes) written inside user-pasted HTML. */
export function detectEmbeddedPageRule(rawHtml: string): DetectedPageRule | null {
  const block = findAtPageBlock(rawHtml);
  if (!block) return null;
  const { boxes, topLevelDeclarations } = parsePageMarginBoxes(block.inner);
  const body = topLevelDeclarations.trim();
  const marginMatch = body.match(/margin\s*:\s*([^;]+)/i);
  const parsedMargin = marginMatch ? parsePageMarginShorthand(marginMatch[1]) : null;
  const hasExplicitMargin = parsedMargin !== null;
  const hasZeroMargin =
    hasExplicitMargin &&
    parsedMargin.top === 0 &&
    parsedMargin.right === 0 &&
    parsedMargin.bottom === 0 &&
    parsedMargin.left === 0;
  const sizeMatch = body.match(/size\s*:\s*([^;]+)/i);
  return {
    raw: block.full,
    hasZeroMargin,
    hasExplicitMargin,
    marginMm: parsedMargin,
    sizeHint: sizeMatch ? sizeMatch[1].trim() : null,
    marginBoxes: boxes,
  };
}

/** Separates <style>, <link rel="stylesheet">, and <body> inner markup cleanly. */
export function extractHtmlParts(rawHtml: string): {
  styles: string;
  links: string;
  bodyHtml: string;
} {
  const styleMatches = Array.from(rawHtml.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi));
  const styles = styleMatches.map((m) => m[1]).join('\n');

  const linkMatches = Array.from(rawHtml.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]*>/gi));
  const links = linkMatches.map((m) => m[0]).join('\n');

  const bodyMatch = rawHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch
    ? bodyMatch[1].trim()
    : rawHtml
        .replace(/<!doctype[^>]*>/gi, '')
        .replace(/<head[\s\S]*?<\/head>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<\/?(?:html|body)[^>]*>/gi, '')
        .trim();

  return { styles, links, bodyHtml };
}

export interface HtmlDiagnostic {
  level: 'ok' | 'info' | 'warn';
  message: string;
}

const UNSUPPORTED_CSS_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /backdrop-filter\s*:/i, label: 'backdrop-filter (not supported in PDF 1.4 vector backend)' },
  { re: /mix-blend-mode\s*:/i, label: 'mix-blend-mode (composited flat in vector export)' },
  { re: /position\s*:\s*sticky/i, label: 'position: sticky (treated as static flow)' },
  { re: /clip-path\s*:/i, label: 'clip-path (not clipped by vector backend)' },
  { re: /mask-image\s*:/i, label: 'mask-image (ignored in vector export)' },
  { re: /filter\s*:\s*blur/i, label: 'filter: blur (ignored on non-SVG DOM elements)' },
];

/** Checks pasted custom HTML for common PDF export layout traps and unsupported CSS. */
export function analyzeCustomHtml(
  html: string,
  config: PdfConfig,
  includeStudioChrome = false,
): HtmlDiagnostic[] {
  const results: HtmlDiagnostic[] = [];
  const trimmed = html.trim();

  if (!trimmed) {
    return [{ level: 'warn', message: 'HTML input is empty. Paste markup to preview and export.' }];
  }

  const pageRule = detectEmbeddedPageRule(trimmed);
  if (pageRule) {
    const label = pageRule.marginBoxes.length > 0
      ? `Detected @page rule with ${pageRule.marginBoxes.length} dynamic margin box(es)`
      : `Detected ${pageRule.raw.replace(/\s+/g, ' ').trim()}`;
    results.push({
      level: 'ok',
      message: `${label} — honored verbatim with zero double-margin padding.`,
    });
    const hasCounter = pageRule.marginBoxes.some((b) => /\{pages?\}/i.test(b.contentTemplate));
    if (hasCounter) {
      results.push({
        level: 'ok',
        message: 'Dynamic CSS page counters (counter(page) / counter(pages)) detected and updated per page.',
      });
    } else {
      const { bodyHtml } = extractHtmlParts(trimmed);
      const bodyText = bodyHtml.replace(/<[^>]+>/g, ' ');
      if (/\bpage\s+\d+\b/i.test(bodyText)) {
        results.push({
          level: 'info',
          message: 'Static "Page N" text detected in HTML body — preserved verbatim (use @page margin boxes with counter(page)/counter(pages) for dynamic numbering).',
        });
      }
    }
  } else {
    const { bodyHtml } = extractHtmlParts(trimmed);
    const bodyText = bodyHtml.replace(/<[^>]+>/g, ' ');
    if (/\bpage\s+\d+\b/i.test(bodyText)) {
      results.push({
        level: 'info',
        message: 'Static "Page N" text detected in HTML body — preserved verbatim (use @page margin boxes with counter(page)/counter(pages) for dynamic numbering).',
      });
    }
  }

  if (isFullHtmlDocument(trimmed) && !includeStudioChrome) {
    results.push({
      level: 'ok',
      message: 'Verbatim full HTML mode: no extra headers, footers, or placeholder text injected.',
    });
  } else if (includeStudioChrome) {
    results.push({
      level: 'info',
      message: 'Studio header/footer injection is ON — turn it off for exact verbatim HTML export.',
    });
  }

  let printablePx = 680;
  try {
    const geom = resolvePageGeometry(config);
    if (pageRule?.marginMm) {
      const mPx = (pageRule.marginMm.left + pageRule.marginMm.right) * (96 / 25.4);
      printablePx = Math.max(120, Math.round(geom.widthPx - mPx));
    } else {
      printablePx = geom.contentWidthPx;
    }
  } catch {
    results.push({ level: 'warn', message: 'Fix invalid page size or margins before exporting.' });
  }

  const widthMatches = Array.from(trimmed.matchAll(/width\s*:\s*(\d{3,4})px/gi));
  const oversized = widthMatches.find((m) => Number(m[1]) > printablePx);
  if (oversized) {
    results.push({
      level: 'warn',
      message: `Fixed width (${oversized[1]}px) exceeds printable width (${printablePx}px). Use max-width: 100% to avoid clipping.`,
    });
  }

  const hasTables = /<table\b/i.test(trimmed);
  const hasThead = /<thead\b/i.test(trimmed);
  if (hasTables && hasThead) {
    results.push({
      level: 'ok',
      message: 'Repeating <thead> table header detected and protected.',
    });
  }

  for (const pat of UNSUPPORTED_CSS_PATTERNS) {
    if (pat.re.test(trimmed)) {
      results.push({ level: 'warn', message: `CSS feature warning: ${pat.label}.` });
    }
  }

  return results;
}

/**
 * Builds an exact HTML document preserving the user's CSS, layout, colors, and @page rules verbatim.
 * NEVER injects Studio header/footer text unless includeStudioChrome is explicitly true.
 * NEVER introduces double margins when user HTML already declares @page { margin: ... }.
 */
export function buildCustomHtmlDocument(
  rawHtml: string,
  config: PdfConfig,
  forPrint = false,
  includeStudioChrome = false,
): string {
  if (!rawHtml.trim()) {
    throw new PdfValidationError('Custom HTML content cannot be empty.');
  }

  const geometry = resolvePageGeometry(config);
  const pageRule = detectEmbeddedPageRule(rawHtml);
  const { styles, links, bodyHtml } = extractHtmlParts(rawHtml);

  const effectiveMarginCss = pageRule?.hasExplicitMargin && pageRule.marginMm
    ? `${pageRule.marginMm.top}mm ${pageRule.marginMm.right}mm ${pageRule.marginMm.bottom}mm ${pageRule.marginMm.left}mm`
    : `${geometry.marginMm.top}mm ${geometry.marginMm.right}mm ${geometry.marginMm.bottom}mm ${geometry.marginMm.left}mm`;

  const basePrintCss = buildPrintCss({ ...config, pagination: { ...config.pagination, exactCssPage: !pageRule } }, geometry);
  const existingAtPage = findAtPageBlock(basePrintCss);
  const strippedPrintCss = existingAtPage
    ? basePrintCss.slice(0, existingAtPage.start) + basePrintCss.slice(existingAtPage.end)
    : basePrintCss;

  const safetyCss = `
${pageRule ? pageRule.raw : `@page { size: ${geometry.widthMm}mm ${geometry.heightMm}mm; margin: ${effectiveMarginCss}; }`}
*, *::before, *::after {
  box-sizing: border-box;
  -webkit-print-color-adjust: ${config.pagination.printBackgrounds ? 'exact' : 'economy'} !important;
  print-color-adjust: ${config.pagination.printBackgrounds ? 'exact' : 'economy'} !important;
}
${strippedPrintCss}
`;

  // Full HTML document verbatim mode (no extra headers/footers/placeholder text!)
  // When user HTML defines @page margin, apply it ONCE as body padding for non-print iframe layout;
  // when user HTML specifies margin: 0, padCss is '0'. Never add config margins on top of @page margins.
  if (!includeStudioChrome) {
    const padCss = forPrint || pageRule?.hasZeroMargin ? '0' : effectiveMarginCss;
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${config.metadata.title || 'luma-pdf document'}</title>
  ${links}
  <style>
    html {
      margin: 0;
      padding: 0;
      width: ${forPrint ? '100%' : `${geometry.widthMm}mm`};
      background: #ffffff;
    }
    body {
      margin: 0;
      padding: ${padCss};
      width: 100%;
      background: #ffffff;
    }
    ${styles}
    ${safetyCss}
  </style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
  }

  // Opt-in Studio chrome wrapper with strict overflow wrapping for long names, addresses, and emails
  const chromeBoxStyle =
    'display:flex;justify-content:space-between;align-items:flex-start;gap:12px;width:100%;max-width:100%;font-size:9.5px;color:#64748b;overflow-wrap:anywhere;word-break:break-word;';
  const chromeSlotLeft = 'min-width:0;flex:1;text-align:left;';
  const chromeSlotCenter = 'min-width:0;flex:1;text-align:center;';
  const chromeSlotRight = 'min-width:0;flex:1;text-align:right;';

  const headerHtml = config.header.enabled
    ? `<div style="${chromeBoxStyle}padding:0 0 8px;border-bottom:${config.header.borderRule ? '1px solid #e2e8f0' : 'none'};margin-bottom:12px;"><span style="${chromeSlotLeft}">${interpolateTokens(config.header.left, 1, 1)}</span><span style="${chromeSlotCenter}">${interpolateTokens(config.header.center, 1, 1)}</span><span style="${chromeSlotRight}">${interpolateTokens(config.header.right, 1, 1)}</span></div>`
    : '';
  const footerHtml = config.footer.enabled
    ? `<div style="${chromeBoxStyle}padding:8px 0 0;border-top:${config.footer.borderRule ? '1px solid #e2e8f0' : 'none'};margin-top:12px;"><span style="${chromeSlotLeft}">${interpolateTokens(config.footer.left, 1, 1)}</span><span style="${chromeSlotCenter}">${interpolateTokens(config.footer.center, 1, 1)}</span><span style="${chromeSlotRight}">${interpolateTokens(config.footer.right, 1, 1)}</span></div>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${config.metadata.title || 'luma-pdf document'}</title>
  ${links}
  <style>
    html { margin: 0; padding: 0; background: #ffffff; width: ${forPrint ? '100%' : `${geometry.widthMm}mm`}; }
    body { margin: 0; padding: ${forPrint || pageRule?.hasZeroMargin ? '0' : effectiveMarginCss}; background: #ffffff; width: 100%; }
    ${styles}
    ${safetyCss}
  </style>
</head>
<body>
  ${headerHtml}
  ${bodyHtml}
  ${footerHtml}
</body>
</html>`;
}

/**
 * Triggers native browser vector PDF print dialog from an isolated hidden iframe.
 * Preserves 100% of modern CSS: rounded borders, Grid, Flexbox, transforms, gradients, SVG, and selectable text.
 */
export function printHtmlExactVector(htmlDoc: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new PdfEnvironmentError('Native vector print requires a browser environment.');
  }

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const frameDoc = iframe.contentDocument;
  const frameWin = iframe.contentWindow;
  if (!frameDoc || !frameWin) {
    iframe.remove();
    throw new PdfEnvironmentError('Could not initialize isolated print iframe.');
  }

  frameDoc.open();
  frameDoc.write(htmlDoc);
  frameDoc.close();

  const runPrint = () => {
    try {
      frameWin.focus();
      frameWin.print();
    } finally {
      setTimeout(() => iframe.remove(), 1200);
    }
  };

  if ('fonts' in frameDoc && frameDoc.fonts?.ready) {
    frameDoc.fonts.ready.then(() => setTimeout(runPrint, 150)).catch(() => setTimeout(runPrint, 200));
  } else {
    setTimeout(runPrint, 240);
  }
}

/**
 * Converts opt-in Studio header/footer configuration into dynamic per-page margin-box rules
 * so {page}/{pages} tokens resolve to real page numbers inside buildVectorPdfBinary.
 */
function buildStudioChromeMarginBoxes(config: PdfConfig): PageMarginBoxRule[] {
  const boxes: PageMarginBoxRule[] = [];
  const resolveStaticPreservingPageTokens = (raw: string) => {
    const sentinelP = '__LUMA_PAGE_NUM__';
    const sentinelT = '__LUMA_TOTAL_PAGES__';
    return interpolateTokens(
      raw.replace(/\{page\}/gi, sentinelP).replace(/\{pages\}|\{totalPages\}/gi, sentinelT),
      1,
      1,
    )
      .replace(new RegExp(sentinelP, 'g'), '{page}')
      .replace(new RegExp(sentinelT, 'g'), '{pages}');
  };

  if (config.header.enabled) {
    const hSkip = !config.header.showOnFirstPage;
    if (config.header.left.trim()) {
      boxes.push({
        position: 'top-left',
        contentTemplate: resolveStaticPreservingPageTokens(config.header.left),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.header.borderRule,
        skipFirstPage: hSkip,
      });
    }
    if (config.header.center.trim()) {
      boxes.push({
        position: 'top-center',
        contentTemplate: resolveStaticPreservingPageTokens(config.header.center),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.header.borderRule,
        skipFirstPage: hSkip,
      });
    }
    if (config.header.right.trim()) {
      boxes.push({
        position: 'top-right',
        contentTemplate: resolveStaticPreservingPageTokens(config.header.right),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.header.borderRule,
        skipFirstPage: hSkip,
      });
    }
  }

  if (config.footer.enabled) {
    const fSkip = !config.footer.showOnFirstPage;
    if (config.footer.left.trim()) {
      boxes.push({
        position: 'bottom-left',
        contentTemplate: resolveStaticPreservingPageTokens(config.footer.left),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.footer.borderRule,
        skipFirstPage: fSkip,
      });
    }
    if (config.footer.center.trim()) {
      boxes.push({
        position: 'bottom-center',
        contentTemplate: resolveStaticPreservingPageTokens(config.footer.center),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.footer.borderRule,
        skipFirstPage: fSkip,
      });
    }
    if (config.footer.right.trim()) {
      boxes.push({
        position: 'bottom-right',
        contentTemplate: resolveStaticPreservingPageTokens(config.footer.right),
        fontSizePx: 9.5,
        color: '#64748b',
        borderRule: config.footer.borderRule,
        skipFirstPage: fSkip,
      });
    }
  }

  return boxes;
}

/**
 * Renders ANY custom HTML + CSS into a crisp, tiny, 100% selectable VECTOR PDF 1.4 binary
 * using zero third-party dependencies — real DOM layout via isolated iframe + pure-TS
 * vector shapes, Bezier rounded corners, skewX/rotate transforms, deduplicated borders,
 * dynamic @page margin-box page counters, and selectable WinAnsi text operators.
 */
export async function renderCustomHtmlToPdf(
  rawHtml: string,
  config: PdfConfig,
  includeStudioChrome = false,
): Promise<PdfGenerationResult> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new PdfEnvironmentError('Direct HTML-to-PDF rendering requires a browser DOM.');
  }
  if (!rawHtml.trim()) {
    throw new PdfValidationError('Custom HTML content cannot be empty.');
  }

  const pageRule = detectEmbeddedPageRule(rawHtml);
  const pageMarginBoxes: PageMarginBoxRule[] = [
    ...(pageRule?.marginBoxes ?? []),
    ...(includeStudioChrome ? buildStudioChromeMarginBoxes(config) : []),
  ];

  // When Studio chrome is enabled for direct PDF export, stamp it dynamically per page
  // instead of baking hardcoded "Page 1 of 1" HTML into the body flow!
  const htmlDoc = buildCustomHtmlDocument(rawHtml, config, false, false);
  return renderHtmlToVectorPdf(htmlDoc, config, { pageMarginBoxes });
}
