import { interpolateTokens } from '../lib/pagelock/pagination';
import type { DocumentBlock, PaginatedPage, PdfConfig, ResolvedPageGeometry } from '../lib/pagelock/types';

interface PageSheetPreviewProps {
  page: PaginatedPage;
  geometry: ResolvedPageGeometry;
  config: PdfConfig;
  showMargins: boolean;
  zoom: number;
  maxDisplayWidth?: number;
}

function getPaperColors(theme: PdfConfig['style']['paperTheme']) {
  if (theme === 'slate') {
    return {
      bg: '#0f172a',
      surface: '#1e293b',
      border: '#334155',
      text: '#f8fafc',
      muted: '#94a3b8',
    };
  }
  if (theme === 'warm') {
    return {
      bg: '#fcf9f4',
      surface: '#f4efe6',
      border: '#e5dccb',
      text: '#1f2937',
      muted: '#57534e',
    };
  }
  return {
    bg: '#ffffff',
    surface: '#f8fafc',
    border: '#e2e8f0',
    text: '#111827',
    muted: '#4b5563',
  };
}

function renderBlock(
  block: DocumentBlock,
  colors: ReturnType<typeof getPaperColors>,
  accentColor: string,
  fontFamily: string,
  baseSizePx: number,
) {
  if (block.kind === 'hero') {
    return (
      <div
        className="overflow-hidden rounded-lg border"
        style={{
          backgroundColor: colors.surface,
          borderColor: colors.border,
          fontFamily,
        }}
      >
        <div className="h-[3.5px] w-full" style={{ backgroundColor: accentColor }} />
        <div className="p-3.5">
        {block.badgeText && (
          <div
            className="mb-1 text-[9px] font-semibold tracking-[0.06em] uppercase"
            style={{ color: accentColor }}
          >
            {block.badgeText}
          </div>
        )}
        <h3 className="font-semibold tracking-[-0.02em]" style={{ color: colors.text, fontSize: `${baseSizePx + 6}px`, lineHeight: 1.2 }}>
          {block.title}
        </h3>
        {block.subtitle && (
          <p className="mt-1" style={{ color: colors.muted, fontSize: `${baseSizePx - 0.5}px`, lineHeight: 1.45 }}>
            {block.subtitle}
          </p>
        )}
        {block.meta && block.meta.length > 0 && (
          <div
            className="mt-3 grid gap-2 border-t pt-2.5"
            style={{
              borderColor: colors.border,
              gridTemplateColumns: `repeat(${Math.min(4, block.meta.length)}, minmax(0, 1fr))`,
            }}
          >
            {block.meta.map((m) => (
              <div key={m.label}>
                <div className="text-[8.5px]" style={{ color: colors.muted }}>
                  {m.label}
                </div>
                <div className="tabular-nums font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx - 0.5}px` }}>
                  {m.value}
                </div>
              </div>
            ))}
          </div>
        )}
        </div>
      </div>
    );
  }

  if (block.kind === 'heading') {
    return (
      <div className="border-b pb-1.5" style={{ borderColor: colors.border, fontFamily }}>
        <div className="font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx + 2.5}px` }}>
          {block.title}
        </div>
        {block.subtitle && (
          <div className="mt-0.5" style={{ color: colors.muted, fontSize: `${baseSizePx - 1}px` }}>
            {block.subtitle}
          </div>
        )}
      </div>
    );
  }

  if (block.kind === 'paragraph') {
    return (
      <div style={{ fontFamily }}>
        {block.title && (
          <div className="mb-1 font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx}px` }}>
            {block.title}
          </div>
        )}
        <p style={{ color: colors.muted, fontSize: `${baseSizePx - 0.8}px`, lineHeight: 1.55 }}>
          {block.body}
        </p>
      </div>
    );
  }

  if (block.kind === 'callout') {
    return (
      <div
        className="rounded-lg border p-3"
        style={{ backgroundColor: colors.surface, borderColor: colors.border, fontFamily }}
      >
        {block.title && (
          <div className="mb-1 font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx - 0.2}px` }}>
            {block.title}
          </div>
        )}
        <p className="whitespace-pre-line" style={{ color: colors.muted, fontSize: `${baseSizePx - 1}px`, lineHeight: 1.5 }}>
          {block.body}
        </p>
      </div>
    );
  }

  if (block.kind === 'kpi-row' && block.meta) {
    return (
      <div
        className="grid gap-2"
        style={{
          gridTemplateColumns: `repeat(${Math.min(3, block.meta.length)}, minmax(0, 1fr))`,
          fontFamily,
        }}
      >
        {block.meta.map((m) => (
          <div
            key={m.label}
            className="rounded-lg border px-3 py-2"
            style={{ backgroundColor: colors.surface, borderColor: colors.border }}
          >
            <div className="text-[8.5px]" style={{ color: colors.muted }}>
              {m.label}
            </div>
            <div className="mt-0.5 tabular-nums font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx + 1.5}px` }}>
              {m.value}
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (block.kind === 'list' && block.items) {
    return (
      <div style={{ fontFamily }}>
        {block.title && (
          <div className="mb-1 font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx}px` }}>
            {block.title}
          </div>
        )}
        <ul className="space-y-1 pl-3.5" style={{ color: colors.muted, fontSize: `${baseSizePx - 1}px`, listStyleType: 'disc' }}>
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    );
  }

  if (block.kind === 'signature') {
    const left = block.meta?.[0] ?? { label: 'Authorized Signature', value: 'Finance Lead' };
    const right = block.meta?.[1] ?? { label: 'Date', value: 'December 30, 2026' };
    return (
      <div className="grid grid-cols-2 gap-6 pt-2" style={{ fontFamily }}>
        <div>
          <div className="mb-1.5 font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx - 0.5}px` }}>
            {left.value}
          </div>
          <div className="border-b" style={{ borderColor: colors.border }} />
          <div className="mt-1 text-[8.5px]" style={{ color: colors.muted }}>
            {left.label}
          </div>
        </div>
        <div>
          <div className="mb-1.5 font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx - 0.5}px` }}>
            {right.value}
          </div>
          <div className="border-b" style={{ borderColor: colors.border }} />
          <div className="mt-1 text-[8.5px]" style={{ color: colors.muted }}>
            {right.label}
          </div>
        </div>
      </div>
    );
  }

  if (block.kind === 'table' && block.rows) {
    return (
      <div style={{ fontFamily }}>
        {block.title && (
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: colors.text, fontSize: `${baseSizePx - 0.2}px` }}>
              {block.title}
            </span>
            {block.isContinuation && (
              <span className="font-mono text-[8px]" style={{ color: accentColor }}>
                thead repeated
              </span>
            )}
          </div>
        )}
        <div className="overflow-hidden rounded-md border" style={{ borderColor: colors.border }}>
          <table className="w-full border-collapse" style={{ fontSize: `${Math.max(8, baseSizePx - 1.4)}px` }}>
            {block.columns && block.columns.length > 0 && (
              <thead>
                <tr style={{ backgroundColor: colors.surface }}>
                  {block.columns.map((col, idx) => (
                    <th
                      key={col}
                      className="border-b px-2 py-1.5 font-semibold"
                      style={{
                        borderColor: colors.border,
                        color: colors.muted,
                        textAlign: block.columnAlign?.[idx] ?? 'left',
                      }}
                    >
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {block.rows.map((row, rIdx) => (
                <tr
                  key={`${block.id}-r-${rIdx}`}
                  style={{
                    backgroundColor: row.emphasis ? colors.surface : 'transparent',
                  }}
                >
                  {row.cells.map((cell, cIdx) => (
                    <td
                      key={`${rIdx}-${cIdx}`}
                      className="border-b px-2 py-1.5 tabular-nums last:border-b-0"
                      style={{
                        borderColor: colors.border,
                        color: row.emphasis ? colors.text : colors.muted,
                        fontWeight: row.emphasis ? 600 : 400,
                        textAlign: block.columnAlign?.[cIdx] ?? 'left',
                      }}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return null;
}

export function PageSheetPreview({
  page,
  geometry,
  config,
  showMargins,
  zoom,
  maxDisplayWidth,
}: PageSheetPreviewProps) {
  const colors = getPaperColors(config.style.paperTheme);

  // Convert physical mm to a crisp studio display pixel size constrained cleanly to container width
  const basePxPerMm = 2.45 * zoom;
  const maxStageWidth = maxDisplayWidth ? Math.min(560 * zoom, maxDisplayWidth) : 560 * zoom;
  const naturalWidth = geometry.widthMm * basePxPerMm;
  const effectiveScale = naturalWidth > maxStageWidth ? maxStageWidth / naturalWidth : 1;
  const pxPerMm = basePxPerMm * effectiveScale;

  const sheetWidthPx = Math.round(geometry.widthMm * pxPerMm);
  const sheetHeightPx = Math.round(geometry.heightMm * pxPerMm);

  const padTopPx = Math.round(geometry.marginMm.top * pxPerMm);
  const padRightPx = Math.round(geometry.marginMm.right * pxPerMm);
  const padBottomPx = Math.round(geometry.marginMm.bottom * pxPerMm);
  const padLeftPx = Math.round(geometry.marginMm.left * pxPerMm);

  const fontStack =
    config.style.fontFamily === 'georgia'
      ? 'Georgia, "Times New Roman", serif'
      : config.style.fontFamily === 'mono'
        ? '"JetBrains Mono", ui-monospace, monospace'
        : '"Plus Jakarta Sans", system-ui, sans-serif';

  const baseSizePx = Math.max(
    5.5,
    Math.min(12.5, (config.style.baseFontSizePt * 0.92 + 0.5) * geometry.scale * Math.min(1, effectiveScale * 1.1)),
  );

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex w-full items-center justify-between px-0.5 text-[11px] font-mono text-[#7c8392] tabular-nums" style={{ maxWidth: sheetWidthPx }}>
        <span>
          Page {page.pageNumber} of {page.totalPages}
        </span>
        <span>
          {geometry.widthMm} × {geometry.heightMm} mm · {Math.round(page.fillRatio * 100)}% filled
        </span>
      </div>

      <article
        aria-label={`Preview page ${page.pageNumber} of ${page.totalPages}`}
        data-testid={`pdf-page-${page.pageNumber}`}
        className="relative overflow-hidden rounded-sm border border-white/[0.14] transition-transform duration-150"
        style={{
          width: `${sheetWidthPx}px`,
          minHeight: `${sheetHeightPx}px`,
          backgroundColor: colors.bg,
          color: colors.text,
          paddingTop: `${padTopPx}px`,
          paddingRight: `${padRightPx}px`,
          paddingBottom: `${padBottomPx}px`,
          paddingLeft: `${padLeftPx}px`,
        }}
      >
        {showMargins && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute border border-dashed border-[#8b8ef8]/55"
            style={{
              top: `${padTopPx}px`,
              right: `${padRightPx}px`,
              bottom: `${padBottomPx}px`,
              left: `${padLeftPx}px`,
            }}
          />
        )}

        <div
          className="relative flex min-h-full flex-col justify-between gap-2.5 p-1"
          style={{ minHeight: `${Math.max(40, sheetHeightPx - padTopPx - padBottomPx)}px` }}
        >
          {page.hasHeader && (
            <header
              className="flex items-center justify-between gap-2 pb-1.5"
              style={{
                color: colors.muted,
                borderBottom: config.header.borderRule ? `1px solid ${colors.border}` : 'none',
                fontFamily: fontStack,
                fontSize: `${Math.max(5.5, 8.5 * Math.min(1, effectiveScale * 1.1))}px`,
              }}
            >
              <span className="truncate">{interpolateTokens(config.header.left, page.pageNumber, page.totalPages)}</span>
              <span className="truncate">{interpolateTokens(config.header.center, page.pageNumber, page.totalPages)}</span>
              <span className="truncate">{interpolateTokens(config.header.right, page.pageNumber, page.totalPages)}</span>
            </header>
          )}

          <div
            className="flex flex-1 flex-col gap-3"
            style={{
              transform: geometry.scale !== 1 ? `scale(${geometry.scale})` : undefined,
              transformOrigin: 'top left',
              width: geometry.scale !== 1 ? `${(100 / geometry.scale).toFixed(2)}%` : undefined,
            }}
          >
            {page.blocks.map((placed) => (
              <div key={placed.block.id}>
                {renderBlock(placed.block, colors, config.style.accentColor, fontStack, baseSizePx)}
              </div>
            ))}
          </div>

          {page.hasFooter && (
            <footer
              className="flex items-center justify-between gap-2 pt-1.5 tabular-nums"
              style={{
                color: colors.muted,
                borderTop: config.footer.borderRule ? `1px solid ${colors.border}` : 'none',
                fontFamily: fontStack,
                fontSize: `${Math.max(5.5, 8.5 * Math.min(1, effectiveScale * 1.1))}px`,
              }}
            >
              <span className="truncate">{interpolateTokens(config.footer.left, page.pageNumber, page.totalPages)}</span>
              <span className="truncate">{interpolateTokens(config.footer.center, page.pageNumber, page.totalPages)}</span>
              <span className="truncate">{interpolateTokens(config.footer.right, page.pageNumber, page.totalPages)}</span>
            </footer>
          )}
        </div>
      </article>
    </div>
  );
}
