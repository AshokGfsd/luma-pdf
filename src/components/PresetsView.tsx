import { ArrowUpRight, Download } from 'lucide-react';
import { DOCUMENT_PRESETS } from '../data/presets';
import { DEFAULT_CONFIG } from '../lib/pagelock/geometry';
import { paginateBlocks } from '../lib/pagelock/pagination';
import { generatePdfBinary, triggerBrowserDownload } from '../lib/pagelock/pdfWriter';
import type { DocumentPreset, PdfConfig } from '../lib/pagelock/types';

interface PresetsViewProps {
  activePresetId: string;
  onSelectPreset: (preset: DocumentPreset) => void;
}

function mergePresetConfig(preset: DocumentPreset): PdfConfig {
  return {
    ...DEFAULT_CONFIG,
    ...preset.configOverrides,
    margins: { ...DEFAULT_CONFIG.margins, ...preset.configOverrides.margins },
    header: { ...DEFAULT_CONFIG.header, ...preset.configOverrides.header },
    footer: { ...DEFAULT_CONFIG.footer, ...preset.configOverrides.footer },
    pagination: { ...DEFAULT_CONFIG.pagination, ...preset.configOverrides.pagination },
    style: { ...DEFAULT_CONFIG.style, ...preset.configOverrides.style },
    metadata: { ...DEFAULT_CONFIG.metadata, ...preset.configOverrides.metadata },
  };
}

function MiniSheetGraphic({ preset, config }: { preset: DocumentPreset; config: PdfConfig }) {
  const isLandscape = config.orientation === 'landscape';
  const isSlate = config.style.paperTheme === 'slate';
  const isWarm = config.style.paperTheme === 'warm';
  const bg = isSlate ? '#0f172a' : isWarm ? '#fcf9f4' : '#ffffff';
  const bar = isSlate ? '#334155' : isWarm ? '#e5dccb' : '#e2e8f0';
  const surface = isSlate ? '#1e293b' : isWarm ? '#f4efe6' : '#f1f5f9';

  return (
    <div className="relative flex h-44 items-center justify-center overflow-hidden border-b border-white/[0.07] bg-[#141518] p-5">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.035]"
        style={{
          backgroundImage:
            'linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      />
      <div
        className="relative flex flex-col justify-between rounded-sm border border-white/[0.16] p-3"
        style={{
          width: isLandscape ? '184px' : preset.id === 'shipping-label' ? '92px' : '106px',
          height: isLandscape ? '130px' : '142px',
          backgroundColor: bg,
        }}
      >
        <div className="space-y-1.5">
          <div className="h-1 w-full rounded-full" style={{ backgroundColor: config.style.accentColor }} />
          <div className="h-2.5 w-3/4 rounded-sm" style={{ backgroundColor: isSlate ? '#e2e8f0' : '#111827', opacity: 0.85 }} />
          <div className="h-1.5 w-full rounded-sm" style={{ backgroundColor: bar }} />
          <div className="h-1.5 w-2/3 rounded-sm" style={{ backgroundColor: bar }} />
        </div>
        <div className="grid grid-cols-3 gap-1">
          <div className="h-4 rounded-sm" style={{ backgroundColor: surface }} />
          <div className="h-4 rounded-sm" style={{ backgroundColor: surface }} />
          <div className="h-4 rounded-sm" style={{ backgroundColor: surface }} />
        </div>
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-sm" style={{ backgroundColor: bar }} />
          <div className="h-1.5 w-full rounded-sm" style={{ backgroundColor: bar }} />
          <div className="h-1.5 w-4/5 rounded-sm" style={{ backgroundColor: bar }} />
        </div>
      </div>
    </div>
  );
}

export function PresetsView({ activePresetId, onSelectPreset }: PresetsViewProps) {
  return (
    <div className="space-y-7">
      <div className="max-w-2xl space-y-2">
        <h1 className="text-[clamp(1.6rem,2.6vw,2.1rem)] font-semibold tracking-[-0.025em] text-white [text-wrap:balance]">
          Presets & layout examples
        </h1>
        <p className="text-sm leading-relaxed text-[#9ca3af]">
          Explore production document profiles covering multi-page invoices with repeating headers, landscape credentials, editorial proposals, and exact custom thermal labels.
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
        {DOCUMENT_PRESETS.map((preset) => {
          const merged = mergePresetConfig(preset);
          const { diagnostics, geometry } = paginateBlocks(preset.blocks, merged);
          const isCurrent = preset.id === activePresetId;

          return (
            <article
              key={preset.id}
              className={`flex flex-col overflow-hidden rounded-2xl border bg-[#17181b] transition-colors ${
                isCurrent ? 'border-[#8b8ef8]/60' : 'border-white/[0.08] hover:border-white/[0.16]'
              }`}
            >
              <MiniSheetGraphic preset={preset} config={merged} />

              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-sm font-semibold text-white">{preset.name}</h2>
                  <span className="shrink-0 text-[11px] font-mono tabular-nums text-[#8e95a2]">
                    {diagnostics.pageCount}p
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8e95a2]">
                  <span>{preset.category}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {geometry.widthMm}×{geometry.heightMm}mm
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize">{merged.orientation}</span>
                </div>

                <p className="mt-3 flex-1 text-xs leading-relaxed text-[#9ca3af]">
                  {preset.summary}
                </p>

                <div className="mt-5 flex items-center gap-2 pt-4 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => onSelectPreset(preset)}
                    className={
                      isCurrent
                        ? 'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#2a2c34] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#363943]'
                        : 'inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#f3f4f6] px-3 py-2 text-xs font-semibold text-[#111214] transition-colors hover:bg-white'
                    }
                  >
                    <span>{isCurrent ? 'Open current' : 'Open in Playground'}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Export ${preset.name} PDF`}
                    onClick={() => {
                      const pdf = generatePdfBinary(preset.blocks, merged);
                      triggerBrowserDownload(pdf);
                    }}
                    className="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/[0.12] bg-[#202227] p-2 text-white transition-colors hover:bg-[#2a2d34]"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
