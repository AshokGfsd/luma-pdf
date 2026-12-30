import { Check, Copy, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { generateUsageCode, type CodeTarget } from '../lib/pagelock/codegen';
import { PAGE_PRESETS_MM } from '../lib/pagelock/geometry';
import type { LengthUnit, PageFormat, PdfConfig } from '../lib/pagelock/types';
import { CustomSelect, type CustomSelectOption } from './CustomSelect';

type InspectorTab = 'page' | 'rules' | 'code';

interface InspectorPanelProps {
  config: PdfConfig;
  onChange: (updater: (prev: PdfConfig) => PdfConfig) => void;
  onReset: () => void;
  configError: string | null;
}

const ACCENT_SWATCHES = ['#4f46e5', '#0ea5e9', '#b45309', '#111827', '#8b8ef8'];

const FORMAT_OPTIONS: CustomSelectOption<PageFormat>[] = [
  ...(Object.entries(PAGE_PRESETS_MM) as Array<[Exclude<PageFormat, 'Custom'>, { width: number; height: number; label: string }]>).map(
    ([key, meta]) => {
      const match = meta.label.match(/^([^(]+)\s*\(([^)]+)\)$/);
      return {
        value: key,
        label: match ? match[1].trim() : meta.label,
        hint: match ? match[2].trim() : undefined,
      };
    },
  ),
  { value: 'Custom', label: 'Custom dimensions', hint: 'Manual width & height' },
];

const UNIT_OPTIONS: CustomSelectOption<LengthUnit>[] = (['mm', 'cm', 'in', 'pt', 'px'] as LengthUnit[]).map(
  (u) => ({ value: u, label: u }),
);

const FONT_OPTIONS: CustomSelectOption<PdfConfig['style']['fontFamily']>[] = [
  { value: 'inter', label: 'Sans' },
  { value: 'georgia', label: 'Serif' },
  { value: 'mono', label: 'Monospace' },
];

function ToggleRow({
  label,
  description,
  checked,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="text-xs font-medium text-[#d1d5db]">{label}</div>
        <div className="mt-0.5 text-[11px] leading-snug text-[#7c8392]">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onToggle}
        className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8] ${
          checked ? 'bg-[#8b8ef8]' : 'bg-white/[0.14]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
            checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
          }`}
        />
      </button>
    </div>
  );
}

export function InspectorPanel({ config, onChange, onReset, configError }: InspectorPanelProps) {
  const [tab, setTab] = useState<InspectorTab>('page');
  const [codeTarget, setCodeTarget] = useState<CodeTarget>('browser');
  const [uniformMargins, setUniformMargins] = useState(
    config.margins.top === config.margins.right &&
      config.margins.top === config.margins.bottom &&
      config.margins.top === config.margins.left,
  );
  const [copied, setCopied] = useState(false);

  const generatedCode = (() => {
    try {
      return generateUsageCode(config, codeTarget);
    } catch {
      return '// Fix invalid page dimensions or margins to generate runnable code.';
    }
  })();

  const handleCopyCode = async () => {
    await navigator.clipboard.writeText(generatedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <aside
      data-tour="inspector-panel"
      aria-label="PDF configuration inspector"
      className="rounded-2xl border border-white/[0.08] bg-[#18191d] lg:sticky lg:top-[76px]"
    >
      {/* Panel header matching Luma Tour */}
      <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3.5">
        <h2 className="text-sm font-semibold text-white">Customize PDF</h2>
        <button
          type="button"
          onClick={onReset}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-[#9ca3af] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>Reset</span>
        </button>
      </div>

      {/* Tab bar */}
      <div className="border-b border-white/[0.07] bg-[#15161a] px-3 py-2">
        <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#141518] p-1" role="tablist" aria-label="Inspector sections">
          {([
            ['page', 'Page'],
            ['rules', 'Rules'],
            ['code', 'Code'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              onClick={() => setTab(key)}
              className={
                tab === key
                  ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-3 py-1.5 text-xs font-medium text-white transition-colors focus-visible:outline-2 focus-visible:outline-[#8b8ef8]'
                  : 'cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium text-[#8e95a2] transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-[#8b8ef8]'
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4">
        {tab === 'page' && (
          <div className="space-y-4">
            <div>
              <label htmlFor="page-format" className="mb-1.5 block text-xs font-medium text-[#d1d5db]">
                Page Format
              </label>
              <CustomSelect
                id="page-format"
                value={config.format}
                options={FORMAT_OPTIONS}
                onChange={(next) => {
                  onChange((prev) => ({
                    ...prev,
                    format: next,
                    width: next === 'Custom' ? prev.width : PAGE_PRESETS_MM[next].width,
                    height: next === 'Custom' ? prev.height : PAGE_PRESETS_MM[next].height,
                    unit: next === 'Custom' ? prev.unit : 'mm',
                  }));
                }}
              />
            </div>

            {config.format === 'Custom' && (
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.07] bg-[#141518] p-3">
                <div>
                  <label htmlFor="custom-width" className="mb-1 block text-[11px] text-[#8e95a2]">
                    Width
                  </label>
                  <input
                    id="custom-width"
                    type="number"
                    value={config.width}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, width: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 font-mono text-xs tabular-nums text-white focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                </div>
                <div>
                  <label htmlFor="custom-height" className="mb-1 block text-[11px] text-[#8e95a2]">
                    Height
                  </label>
                  <input
                    id="custom-height"
                    type="number"
                    value={config.height}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, height: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 font-mono text-xs tabular-nums text-white focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                </div>
                <div>
                  <label htmlFor="custom-unit" className="mb-1 block text-[11px] text-[#8e95a2]">
                    Unit
                  </label>
                  <CustomSelect
                    id="custom-unit"
                    value={config.unit}
                    options={UNIT_OPTIONS}
                    mono
                    compact
                    onChange={(next) =>
                      onChange((prev) => ({ ...prev, unit: next }))
                    }
                  />
                </div>
              </div>
            )}

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#d1d5db]">Orientation</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#141518] p-1">
                {(['portrait', 'landscape'] as const).map((orient) => (
                  <button
                    key={orient}
                    type="button"
                    onClick={() => onChange((prev) => ({ ...prev, orientation: orient }))}
                    className={
                      config.orientation === orient
                        ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-3 py-1.5 text-xs font-medium capitalize text-white transition-colors'
                        : 'cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium capitalize text-[#8e95a2] transition-colors hover:text-white'
                    }
                  >
                    {orient}
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-white/[0.07] pt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-[#d1d5db]">Margins (mm)</span>
                <button
                  type="button"
                  onClick={() => setUniformMargins((v) => !v)}
                  className="cursor-pointer text-[11px] font-medium text-[#8b8ef8] hover:text-white focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                >
                  {uniformMargins ? 'Per edge' : 'Uniform'}
                </button>
              </div>
              {uniformMargins ? (
                <div className="flex items-center gap-3">
                  <input
                    aria-label="Uniform page margin in millimeters"
                    type="range"
                    min={0}
                    max={45}
                    step={1}
                    value={config.margins.top}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      onChange((prev) => ({
                        ...prev,
                        margins: { top: val, right: val, bottom: val, left: val },
                      }));
                    }}
                    className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.12] accent-[#8b8ef8]"
                  />
                  <span className="w-12 text-right font-mono text-xs tabular-nums text-[#d4d8e0]">
                    {config.margins.top}mm
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {(['top', 'right', 'bottom', 'left'] as const).map((edge) => (
                    <div key={edge}>
                      <label htmlFor={`margin-${edge}`} className="mb-1 block text-[10.5px] capitalize text-[#8e95a2]">
                        {edge}
                      </label>
                      <input
                        id={`margin-${edge}`}
                        type="number"
                        min={0}
                        max={180}
                        value={config.margins[edge]}
                        onChange={(e) =>
                          onChange((prev) => ({
                            ...prev,
                            margins: { ...prev.margins, [edge]: Number(e.target.value) },
                          }))
                        }
                        className="w-full rounded-lg border border-white/[0.1] bg-[#202126] px-2 py-1.5 font-mono text-xs tabular-nums text-white focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.07] pt-4">
              <span className="mb-2 block text-xs font-medium text-[#d1d5db]">Paper Theme</span>
              <div className="grid grid-cols-3 gap-2">
                {(['light', 'warm', 'slate'] as const).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() =>
                      onChange((prev) => ({ ...prev, style: { ...prev.style, paperTheme: theme } }))
                    }
                    className={
                      config.style.paperTheme === theme
                        ? 'cursor-pointer whitespace-nowrap rounded-lg border border-[#8b8ef8] bg-[#8b8ef8]/15 px-2 py-2 text-xs font-medium capitalize text-white transition-colors'
                        : 'cursor-pointer whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#202126] px-2 py-2 text-xs font-medium capitalize text-[#b4bac4] transition-colors hover:border-white/20 hover:text-white'
                    }
                  >
                    {theme}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] pt-4">
              <div>
                <label htmlFor="font-select" className="mb-1.5 block text-xs font-medium text-[#d1d5db]">
                  Font Family
                </label>
                <CustomSelect
                  id="font-select"
                  value={config.style.fontFamily}
                  options={FONT_OPTIONS}
                  onChange={(next) =>
                    onChange((prev) => ({
                      ...prev,
                      style: { ...prev.style, fontFamily: next },
                    }))
                  }
                />
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#d1d5db]">Accent</span>
                <div className="flex h-[34px] items-center gap-2">
                  {ACCENT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Set accent color ${hex}`}
                      onClick={() =>
                        onChange((prev) => ({ ...prev, style: { ...prev.style, accentColor: hex } }))
                      }
                      className={`h-5 w-5 cursor-pointer rounded-full border transition-transform ${
                        config.style.accentColor === hex
                          ? 'scale-110 border-white ring-2 ring-[#8b8ef8]/60'
                          : 'border-white/20 hover:scale-105'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="border-t border-white/[0.07] pt-4">
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="scale-range" className="text-xs font-medium text-[#d1d5db]">
                  Content Scale
                </label>
                <span className="font-mono text-xs tabular-nums text-[#d4d8e0]">
                  {Math.round(config.pagination.scale * 100)}%
                </span>
              </div>
              <input
                id="scale-range"
                type="range"
                min={0.75}
                max={1.25}
                step={0.05}
                value={config.pagination.scale}
                onChange={(e) =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, scale: Number(e.target.value) },
                  }))
                }
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-white/[0.12] accent-[#8b8ef8]"
              />
            </div>

            <div className="border-t border-white/[0.07] pt-4">
              <label htmlFor="export-filename" className="mb-1.5 block text-xs font-medium text-[#d1d5db]">
                Output Filename
              </label>
              <input
                id="export-filename"
                type="text"
                value={config.filename}
                onChange={(e) => onChange((prev) => ({ ...prev, filename: e.target.value }))}
                placeholder="document.pdf"
                className="w-full rounded-lg border border-white/[0.1] bg-[#202126] px-3 py-2 font-mono text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
              />
            </div>
          </div>
        )}

        {tab === 'rules' && (
          <div className="divide-y divide-white/[0.06]">
            <div className="pb-2">
              <h3 className="mb-1 text-xs font-semibold text-white">Pagination Protection</h3>
              <ToggleRow
                label="Avoid break inside cards"
                description="Keeps callouts, KPI strips, and signatures intact."
                checked={config.pagination.avoidBreakInside}
                onToggle={() =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, avoidBreakInside: !prev.pagination.avoidBreakInside },
                  }))
                }
              />
              <ToggleRow
                label="Repeat table headers"
                description="Clones <thead> on continuation pages automatically."
                checked={config.pagination.repeatTableHeaders}
                onToggle={() =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, repeatTableHeaders: !prev.pagination.repeatTableHeaders },
                  }))
                }
              />
              <ToggleRow
                label="Keep headings with next"
                description="Prevents orphaned titles stranded at page bottom."
                checked={config.pagination.keepHeadingsWithNext}
                onToggle={() =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, keepHeadingsWithNext: !prev.pagination.keepHeadingsWithNext },
                  }))
                }
              />
              <ToggleRow
                label="Print backgrounds"
                description="Preserves fills, gradients, and dark paper themes."
                checked={config.pagination.printBackgrounds}
                onToggle={() =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, printBackgrounds: !prev.pagination.printBackgrounds },
                  }))
                }
              />
              <ToggleRow
                label="Exact @page CSS size"
                description="Locks PDF MediaBox strictly to HTML width and height."
                checked={config.pagination.exactCssPage}
                onToggle={() =>
                  onChange((prev) => ({
                    ...prev,
                    pagination: { ...prev.pagination, exactCssPage: !prev.pagination.exactCssPage },
                  }))
                }
              />
            </div>

            <div className="py-3 space-y-3">
              <ToggleRow
                label="Running header"
                description="Top margin zone with token support."
                checked={config.header.enabled}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, header: { ...prev.header, enabled: !prev.header.enabled } }))
                }
              />
              {config.header.enabled && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="Header left text"
                    type="text"
                    value={config.header.left}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, header: { ...prev.header, left: e.target.value } }))
                    }
                    placeholder="Left text"
                    className="rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                  <input
                    aria-label="Header right text"
                    type="text"
                    value={config.header.right}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, header: { ...prev.header, right: e.target.value } }))
                    }
                    placeholder="Right text"
                    className="rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                </div>
              )}
            </div>

            <div className="pt-3 space-y-3">
              <ToggleRow
                label="Running footer"
                description="Supports {{page}} and {{totalPages}}."
                checked={config.footer.enabled}
                onToggle={() =>
                  onChange((prev) => ({ ...prev, footer: { ...prev.footer, enabled: !prev.footer.enabled } }))
                }
              />
              {config.footer.enabled && (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    aria-label="Footer left text"
                    type="text"
                    value={config.footer.left}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, footer: { ...prev.footer, left: e.target.value } }))
                    }
                    placeholder="Left text"
                    className="rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                  <input
                    aria-label="Footer right text"
                    type="text"
                    value={config.footer.right}
                    onChange={(e) =>
                      onChange((prev) => ({ ...prev, footer: { ...prev.footer, right: e.target.value } }))
                    }
                    placeholder="Page {{page}} of {{totalPages}}"
                    className="rounded-lg border border-white/[0.1] bg-[#202126] px-2.5 py-1.5 text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'code' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#141518] p-1">
                {([
                  ['browser', 'Browser'],
                  ['node', 'Node.js'],
                  ['express', 'Express'],
                  ['css', '@page'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCodeTarget(key)}
                    className={
                      codeTarget === key
                        ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-2 py-1 text-[11px] font-medium text-white transition-colors'
                        : 'cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium text-[#8e95a2] transition-colors hover:text-white'
                    }
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleCopyCode}
                aria-label="Copy generated code"
                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-white/[0.1] bg-[#23242a] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:border-white/20"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            {configError && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {configError}
              </div>
            )}

            <pre className="max-h-[430px] overflow-auto rounded-xl border border-white/[0.08] bg-[#111214] p-3.5 font-mono text-[11px] leading-relaxed text-[#d4d8e0]">
              <code>{generatedCode}</code>
            </pre>
          </div>
        )}
      </div>
    </aside>
  );
}
