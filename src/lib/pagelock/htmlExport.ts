import { buildPrintCss, resolvePageGeometry } from './geometry';
import { interpolateTokens, paginateBlocks } from './pagination';
import type { DocumentBlock, PdfConfig } from './types';

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function renderBlockHtml(block: DocumentBlock): string {
  if (block.kind === 'hero') {
    const metaHtml = (block.meta ?? [])
      .map(
        (m) =>
          `<div><div class="meta-label">${escapeHtml(m.label)}</div><div class="meta-value">${escapeHtml(m.value)}</div></div>`,
      )
      .join('');
    return `<section class="card hero pagelock-avoid-break">
      ${block.badgeText ? `<div class="kicker">${escapeHtml(block.badgeText)}</div>` : ''}
      <h1>${escapeHtml(block.title ?? '')}</h1>
      ${block.subtitle ? `<p class="subtitle">${escapeHtml(block.subtitle)}</p>` : ''}
      ${metaHtml ? `<div class="meta-grid">${metaHtml}</div>` : ''}
    </section>`;
  }

  if (block.kind === 'heading') {
    return `<div class="section-heading pagelock-heading">
      <h2>${escapeHtml(block.title ?? '')}</h2>
      ${block.subtitle ? `<p>${escapeHtml(block.subtitle)}</p>` : ''}
    </div>`;
  }

  if (block.kind === 'paragraph') {
    return `<div class="para pagelock-avoid-break">
      ${block.title ? `<h3>${escapeHtml(block.title)}</h3>` : ''}
      <p>${escapeHtml(block.body ?? '')}</p>
    </div>`;
  }

  if (block.kind === 'callout') {
    return `<div class="card callout pagelock-avoid-break">
      ${block.title ? `<h3>${escapeHtml(block.title)}</h3>` : ''}
      <p>${escapeHtml(block.body ?? '')}</p>
    </div>`;
  }

  if (block.kind === 'kpi-row') {
    const cards = (block.meta ?? [])
      .map(
        (m) =>
          `<div class="kpi"><div class="meta-label">${escapeHtml(m.label)}</div><div class="kpi-value">${escapeHtml(m.value)}</div></div>`,
      )
      .join('');
    return `<div class="kpi-grid pagelock-avoid-break">${cards}</div>`;
  }

  if (block.kind === 'list') {
    const items = (block.items ?? []).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
    return `<div class="list-block pagelock-avoid-break">
      ${block.title ? `<h3>${escapeHtml(block.title)}</h3>` : ''}
      <ul>${items}</ul>
    </div>`;
  }

  if (block.kind === 'signature') {
    const left = block.meta?.[0] ?? { label: 'Authorized Signature', value: 'Finance Lead' };
    const right = block.meta?.[1] ?? { label: 'Date', value: 'December 30, 2026' };
    return `<div class="signature-grid pagelock-avoid-break">
      <div><div class="sig-name">${escapeHtml(left.value)}</div><div class="sig-line"></div><div class="meta-label">${escapeHtml(left.label)}</div></div>
      <div><div class="sig-name">${escapeHtml(right.value)}</div><div class="sig-line"></div><div class="meta-label">${escapeHtml(right.label)}</div></div>
    </div>`;
  }

  if (block.kind === 'divider') {
    return `<hr class="divider" />`;
  }

  if (block.kind === 'table' && block.rows) {
    const thead =
      block.columns && block.columns.length > 0
        ? `<thead><tr>${block.columns
            .map(
              (c, i) =>
                `<th style="text-align:${block.columnAlign?.[i] ?? 'left'}">${escapeHtml(c)}</th>`,
            )
            .join('')}</tr></thead>`
        : '';
    const tbody = block.rows
      .map(
        (r) =>
          `<tr class="${r.emphasis ? 'emphasis' : ''}">${r.cells
            .map(
              (cell, i) =>
                `<td style="text-align:${block.columnAlign?.[i] ?? 'left'}">${escapeHtml(cell)}</td>`,
            )
            .join('')}</tr>`,
      )
      .join('');
    return `<div class="table-wrap">
      ${block.title ? `<h3 class="table-title">${escapeHtml(block.title)}</h3>` : ''}
      <table>${thead}<tbody>${tbody}</tbody></table>
    </div>`;
  }

  return `<div class="card pagelock-avoid-break"><h3>${escapeHtml(block.title ?? '')}</h3><p>${escapeHtml(block.body ?? '')}</p></div>`;
}

/**
 * Exports a self-contained HTML5 document with exact @page print rules and modern CSS.
 */
export function buildPrintableHtml(blocks: DocumentBlock[], config: PdfConfig): string {
  const geometry = resolvePageGeometry(config);
  const { pages } = paginateBlocks(blocks, config);
  const printCss = buildPrintCss(config, geometry);

  const bg =
    config.style.paperTheme === 'slate' ? '#0f172a' : config.style.paperTheme === 'warm' ? '#fcf9f4' : '#ffffff';
  const surface =
    config.style.paperTheme === 'slate' ? '#1e293b' : config.style.paperTheme === 'warm' ? '#f4efe6' : '#f8fafc';
  const text = config.style.paperTheme === 'slate' ? '#f8fafc' : '#111827';
  const muted = config.style.paperTheme === 'slate' ? '#94a3b8' : '#4b5563';
  const border = config.style.paperTheme === 'slate' ? '#334155' : '#e2e8f0';

  const pagesHtml = pages
    .map((page) => {
      const headerHtml = page.hasHeader
        ? `<header class="running-header"><span>${escapeHtml(interpolateTokens(config.header.left, page.pageNumber, page.totalPages))}</span><span>${escapeHtml(interpolateTokens(config.header.center, page.pageNumber, page.totalPages))}</span><span>${escapeHtml(interpolateTokens(config.header.right, page.pageNumber, page.totalPages))}</span></header>`
        : '';
      const footerHtml = page.hasFooter
        ? `<footer class="running-footer"><span>${escapeHtml(interpolateTokens(config.footer.left, page.pageNumber, page.totalPages))}</span><span>${escapeHtml(interpolateTokens(config.footer.center, page.pageNumber, page.totalPages))}</span><span>${escapeHtml(interpolateTokens(config.footer.right, page.pageNumber, page.totalPages))}</span></footer>`
        : '';
      const bodyHtml = page.blocks.map((b) => renderBlockHtml(b.block)).join('\n');
      return `<article class="sheet ${page.pageNumber > 1 ? 'pagelock-page-break' : ''}">${headerHtml}<div class="sheet-body">${bodyHtml}</div>${footerHtml}</article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(config.metadata.title)}</title>
  <style>
    ${printCss}
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; color: ${text}; background: ${bg}; font-size: ${config.style.baseFontSizePt}pt; line-height: ${config.style.lineHeight}; }
    .sheet { width: ${geometry.widthMm}mm; min-height: ${geometry.heightMm}mm; padding: ${geometry.marginMm.top}mm ${geometry.marginMm.right}mm ${geometry.marginMm.bottom}mm ${geometry.marginMm.left}mm; display: flex; flex-direction: column; gap: 4.5mm; background: ${bg}; }
    .sheet-body { flex: 1; display: flex; flex-direction: column; gap: 4.5mm; }
    .running-header, .running-footer { display: flex; justify-content: space-between; font-size: 7.5pt; color: ${muted}; }
    .running-header { padding-bottom: 2mm; border-bottom: ${config.header.borderRule ? `1px solid ${border}` : 'none'}; }
    .running-footer { padding-top: 2mm; border-top: ${config.footer.borderRule ? `1px solid ${border}` : 'none'}; }
    .card { background: ${surface}; border: 1px solid ${border}; border-radius: 6px; padding: 5mm; }
    .hero { border-top: 3px solid ${config.style.accentColor}; }
    .kicker { font-size: 7.5pt; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${config.style.accentColor}; margin-bottom: 2mm; }
    h1 { margin: 0 0 2mm; font-size: ${config.style.baseFontSizePt + 8}pt; }
    h2 { margin: 0 0 1mm; font-size: ${config.style.baseFontSizePt + 3}pt; }
    h3 { margin: 0 0 1.5mm; font-size: ${config.style.baseFontSizePt + 0.5}pt; }
    p { margin: 0; color: ${muted}; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(30mm, 1fr)); gap: 3mm; margin-top: 4mm; padding-top: 3mm; border-top: 1px solid ${border}; }
    .meta-label { font-size: 7pt; color: ${muted}; margin-bottom: 0.5mm; }
    .meta-value { font-size: 8.5pt; font-weight: 600; color: ${text}; }
    .section-heading { border-bottom: 1px solid ${border}; padding-bottom: 2mm; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3mm; }
    .kpi { background: ${surface}; border: 1px solid ${border}; border-radius: 6px; padding: 3.5mm; }
    .kpi-value { font-size: 13pt; font-weight: 700; color: ${text}; margin-top: 1mm; }
    table { width: 100%; border-collapse: collapse; font-size: 8.2pt; }
    th { background: ${surface}; color: ${muted}; font-weight: 600; padding: 2.2mm; border: 1px solid ${border}; }
    td { padding: 2.2mm; border-bottom: 1px solid ${border}; color: ${muted}; }
    tr.emphasis td { background: ${surface}; color: ${text}; font-weight: 700; }
    .list-block ul { margin: 1mm 0 0; padding-left: 4.5mm; color: ${muted}; }
    .signature-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10mm; margin-top: 3mm; }
    .sig-name { font-weight: 600; margin-bottom: 3mm; }
    .sig-line { border-bottom: 1px solid ${border}; margin-bottom: 1.5mm; }
    .divider { border: none; border-top: 1px solid ${border}; margin: 1mm 0; }
  </style>
</head>
<body>
  <main class="pagelock-root">${pagesHtml}</main>
</body>
</html>`;
}
