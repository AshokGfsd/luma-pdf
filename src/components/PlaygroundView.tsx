import { AlertCircle, Check, Download, FileCode2, Printer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildCustomHtmlDocument,
  CUSTOM_HTML_STARTERS,
  printHtmlExactVector,
  renderCustomHtmlToPdf,
} from '../lib/pagelock/customHtml';
import { isPdfError } from '../lib/pagelock/errors';
import { buildPrintableHtml } from '../lib/pagelock/htmlExport';
import { paginateBlocks } from '../lib/pagelock/pagination';
import { generatePdfBinary, triggerBrowserDownload } from '../lib/pagelock/pdfWriter';
import type { DocumentBlock, PdfConfig, PdfGenerationResult } from '../lib/pagelock/types';
import { CustomHtmlEditor } from './CustomHtmlEditor';
import { InspectorPanel } from './InspectorPanel';
import { PageSheetPreview } from './PageSheetPreview';

interface PlaygroundViewProps {
  presetName: string;
  blocks: DocumentBlock[];
  config: PdfConfig;
  onChangeConfig: (updater: (prev: PdfConfig) => PdfConfig) => void;
  onResetPreset: () => void;
  onOpenPresets: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function PlaygroundView({
  presetName,
  blocks,
  config,
  onChangeConfig,
  onResetPreset,
  onOpenPresets,
}: PlaygroundViewProps) {
  const [editorMode, setEditorMode] = useState<'template' | 'html'>('template');
  const [customHtml, setCustomHtml] = useState<string>(CUSTOM_HTML_STARTERS[0].html);
  const [includeStudioChrome, setIncludeStudioChrome] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [viewMode, setViewMode] = useState<'all' | 'single'>('all');
  const [activePageIndex, setActivePageIndex] = useState(0);
  const [showMargins, setShowMargins] = useState(true);
  const [zoom, setZoom] = useState(0.95);
  const [lastExport, setLastExport] = useState<PdfGenerationResult | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);
  const [exportError, setExportError] = useState<{ code: string; message: string; suggestion?: string } | null>(null);
  const [htmlCopied, setHtmlCopied] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageInnerWidth, setStageInnerWidth] = useState<number>(640);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const available = Math.max(240, el.clientWidth - padX);
      setStageInnerWidth(available);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const previewState = useMemo(() => {
    try {
      const result = paginateBlocks(blocks, config);
      return { result, error: null as null | { code: string; message: string; suggestion?: string } };
    } catch (err) {
      if (isPdfError(err)) {
        return {
          result: null,
          error: { code: err.code, message: err.message, suggestion: err.suggestion },
        };
      }
      return {
        result: null,
        error: { code: 'UNKNOWN_ERROR', message: 'Failed to resolve page layout.' },
      };
    }
  }, [blocks, config]);

  const safeActiveIdx = previewState.result
    ? Math.min(activePageIndex, previewState.result.pages.length - 1)
    : 0;

  const handleExportPdf = async () => {
    setExportError(null);
    setExportNote(null);
    setExporting(true);
    try {
      const result =
        editorMode === 'html'
          ? await renderCustomHtmlToPdf(customHtml, config, includeStudioChrome)
          : generatePdfBinary(blocks, config);
      triggerBrowserDownload(result);
      setLastExport(result);
    } catch (err) {
      if (isPdfError(err)) {
        setExportError({ code: err.code, message: err.message, suggestion: err.suggestion });
      } else {
        setExportError({ code: 'EXPORT_FAILED', message: 'Could not generate PDF binary stream.' });
      }
    } finally {
      setExporting(false);
    }
  };

  const handleVectorPrint = () => {
    setExportError(null);
    setLastExport(null);
    try {
      const htmlDoc =
        editorMode === 'html'
          ? buildCustomHtmlDocument(customHtml, config, true, includeStudioChrome)
          : buildPrintableHtml(blocks, config);
      printHtmlExactVector(htmlDoc);
      setExportNote('Opened exact-CSS vector print dialog — select "Save as PDF" to preserve every style pixel-for-pixel.');
    } catch (err) {
      if (isPdfError(err)) {
        setExportError({ code: err.code, message: err.message, suggestion: err.suggestion });
      }
    }
  };

  const handleExportHtml = () => {
    setExportError(null);
    try {
      const html =
        editorMode === 'html'
          ? buildCustomHtmlDocument(customHtml, config, false, includeStudioChrome)
          : buildPrintableHtml(blocks, config);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = config.filename.replace(/\.pdf$/i, '') + '-print.html';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setHtmlCopied(true);
      setTimeout(() => setHtmlCopied(false), 1800);
    } catch (err) {
      if (isPdfError(err)) {
        setExportError({ code: err.code, message: err.message, suggestion: err.suggestion });
      }
    }
  };

  return (
    <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_350px]">
      <div className="min-w-0 space-y-6">
        {/* Hero row aligned flush with top of right inspector panel */}
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div className="max-w-2xl space-y-2">
            <h1 className="text-[clamp(1.6rem,2.6vw,2.1rem)] font-semibold tracking-[-0.025em] text-white [text-wrap:balance]">
              Exact HTML-to-PDF, built for total control
            </h1>
            <p className="text-sm leading-relaxed text-[#9ca3af]">
              Zero-dependency TypeScript engine for browser and Node.js with selectable text, embedded SVG & logo support, exact @page sizing, and smart page breaks.
            </p>
          </div>

          <button
            type="button"
            data-tour="export-pdf"
            onClick={handleExportPdf}
            disabled={Boolean(previewState.error) || exporting}
            className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition-colors hover:bg-white active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting ? 'Exporting…' : 'Export PDF'}</span>
          </button>
        </div>

        {/* Preview stage */}
        <section className="overflow-hidden rounded-2xl border border-white/[0.09] bg-[#17181b]">
          {/* Stage toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#1b1c20] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#9ca3af]">
              <div
                data-tour="mode-switch"
                className="flex items-center gap-1 rounded-lg bg-[#141518] p-0.5"
                role="group"
                aria-label="Editor source mode"
              >
                <button
                  type="button"
                  aria-pressed={editorMode === 'template'}
                  onClick={() => setEditorMode('template')}
                  className={
                    editorMode === 'template'
                      ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-2.5 py-1 text-[11px] font-medium text-white'
                      : 'cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium text-[#8e95a2] hover:text-white'
                  }
                >
                  Template
                </button>
                <button
                  type="button"
                  aria-pressed={editorMode === 'html'}
                  onClick={() => setEditorMode('html')}
                  className={
                    editorMode === 'html'
                      ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-2.5 py-1 text-[11px] font-medium text-white'
                      : 'cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium text-[#8e95a2] hover:text-white'
                  }
                >
                  Custom HTML
                </button>
              </div>

                {editorMode === 'template' ? (
                  <>
                    <button
                      type="button"
                      onClick={onOpenPresets}
                      className="cursor-pointer font-medium text-white transition-colors hover:text-[#8b8ef8] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                    >
                      {presetName}
                    </button>
                    {previewState.result && (
                      <>
                        <span aria-hidden="true" className="hidden sm:inline">·</span>
                        <span className="font-mono text-[11px] tabular-nums text-[#8e95a2]">
                          {previewState.result.geometry.widthMm} × {previewState.result.geometry.heightMm} mm ·{' '}
                          {previewState.result.diagnostics.pageCount}{' '}
                          {previewState.result.diagnostics.pageCount === 1 ? 'page' : 'pages'}
                        </span>
                      </>
                    )}
                  </>
                ) : (
                  <span className="font-mono text-[11px] tabular-nums text-[#8e95a2]">
                    {previewState.result
                      ? `${previewState.result.geometry.widthMm} × ${previewState.result.geometry.heightMm} mm`
                      : 'Custom HTML'}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {editorMode === 'template' && (
                  <>
                    <div className="flex items-center gap-1 rounded-lg bg-[#141518] p-0.5">
                      <button
                        type="button"
                        onClick={() => setViewMode('all')}
                        className={
                          viewMode === 'all'
                            ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-2.5 py-1 text-[11px] font-medium text-white'
                            : 'cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium text-[#8e95a2] hover:text-white'
                        }
                      >
                        All pages
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode('single')}
                        className={
                          viewMode === 'single'
                            ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-2.5 py-1 text-[11px] font-medium text-white'
                            : 'cursor-pointer whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-medium text-[#8e95a2] hover:text-white'
                        }
                      >
                        Single
                      </button>
                    </div>

                    <button
                      type="button"
                      aria-pressed={showMargins}
                      onClick={() => setShowMargins((v) => !v)}
                      className={
                        showMargins
                          ? 'cursor-pointer whitespace-nowrap rounded-md border border-[#8b8ef8] bg-[#8b8ef8]/15 px-2.5 py-1 text-[11px] font-medium text-white'
                          : 'cursor-pointer whitespace-nowrap rounded-md border border-white/[0.1] bg-[#202126] px-2.5 py-1 text-[11px] font-medium text-[#9ca3af] hover:text-white'
                      }
                    >
                      Guides
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setZoom((z) => (z >= 1.05 ? 0.8 : Number((z + 0.12).toFixed(2))))}
                  className="cursor-pointer whitespace-nowrap rounded-md border border-white/[0.1] bg-[#202126] px-2 py-1 font-mono text-[11px] tabular-nums text-[#d1d5db] hover:border-white/20"
                  aria-label="Cycle preview zoom"
                >
                  {Math.round(zoom * 100)}%
                </button>

                <div data-tour="stage-actions" className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleVectorPrint}
                    disabled={Boolean(previewState.error)}
                    className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-white/[0.1] bg-[#202126] px-2.5 py-1 text-[11px] font-medium text-[#d1d5db] transition-colors hover:border-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  >
                    <Printer className="h-3 w-3" />
                    <span>Print</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportHtml}
                    disabled={Boolean(previewState.error)}
                    className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-white/[0.1] bg-[#202126] px-2.5 py-1 text-[11px] font-medium text-[#d1d5db] transition-colors hover:border-white/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
                  >
                    {htmlCopied ? <Check className="h-3 w-3 text-emerald-400" /> : <FileCode2 className="h-3 w-3" />}
                    <span>{htmlCopied ? 'Saved' : 'HTML'}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Canvas area with subtle 36px white grid */}
            <div ref={stageRef} className="relative min-h-[460px] overflow-x-auto bg-[#141518] px-3 py-6 sm:px-8 sm:py-8">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-[0.035]"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, #fff 1px, transparent 1px), linear-gradient(to bottom, #fff 1px, transparent 1px)',
                  backgroundSize: '36px 36px',
                }}
              />

              <div className="relative z-10 flex flex-col items-center gap-8">
                {previewState.error ? (
                  <div
                    role="alert"
                    className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-[#1a1b1f] p-5 text-left"
                  >
                    <div className="flex items-start gap-3">
                      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
                      <div className="space-y-1.5">
                        <div className="font-mono text-xs font-medium text-amber-300">
                          {previewState.error.code}
                        </div>
                        <p className="text-sm font-medium text-white">{previewState.error.message}</p>
                        {previewState.error.suggestion && (
                          <p className="text-xs leading-relaxed text-[#9ca3af]">
                            {previewState.error.suggestion}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                ) : editorMode === 'html' && previewState.result ? (
                  <CustomHtmlEditor
                    html={customHtml}
                    onChangeHtml={setCustomHtml}
                    config={config}
                    geometry={previewState.result.geometry}
                    maxDisplayWidth={stageInnerWidth}
                    zoom={zoom}
                    includeStudioChrome={includeStudioChrome}
                    onToggleStudioChrome={() => setIncludeStudioChrome((v) => !v)}
                  />
                ) : (
                  previewState.result && (
                    <>
                      {viewMode === 'single' && previewState.result.pages.length > 1 && (
                        <div className="flex items-center gap-1 rounded-lg bg-[#18191d] p-1 border border-white/[0.08]">
                          {previewState.result.pages.map((p, idx) => (
                            <button
                              key={p.pageNumber}
                              type="button"
                              onClick={() => setActivePageIndex(idx)}
                              className={
                                safeActiveIdx === idx
                                  ? 'cursor-pointer rounded-md bg-[#2a2c34] px-3 py-1 text-xs font-medium tabular-nums text-white'
                                  : 'cursor-pointer rounded-md px-3 py-1 text-xs font-medium tabular-nums text-[#8e95a2] hover:text-white'
                              }
                            >
                              Page {p.pageNumber}
                            </button>
                          ))}
                        </div>
                      )}

                      {(viewMode === 'single'
                        ? [previewState.result.pages[safeActiveIdx]]
                        : previewState.result.pages
                      ).map((page) => (
                        <PageSheetPreview
                          key={page.pageNumber}
                          page={page}
                          geometry={previewState.result!.geometry}
                          config={config}
                          showMargins={showMargins}
                          zoom={zoom}
                          maxDisplayWidth={stageInnerWidth}
                        />
                      ))}
                    </>
                  )
                )}
              </div>
            </div>

            {/* Export confirmation or error footer bar inside stage */}
            {(lastExport || exportError || exportNote) && (
              <div className="border-t border-white/[0.07] bg-[#1a1b1f] px-4 py-2.5 text-xs">
                {exportError ? (
                  <div className="flex items-center gap-2 text-amber-300">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-mono">{exportError.code}:</span>
                    <span>{exportError.message}</span>
                  </div>
                ) : exportNote ? (
                  <div className="flex items-center gap-2 text-[#cbd5e1]">
                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    <span>{exportNote}</span>
                  </div>
                ) : (
                  lastExport && (() => {
                    const d = lastExport.diagnostics;
                    const issues = d.issues ?? [];
                    const errorIssues = issues.filter((i) => i.severity === 'error');
                    const warnIssues = issues.filter((i) => i.severity === 'warning');
                    const unsupportedIssues = issues.filter((i) => i.severity === 'unsupported');
                    const undetectableIssues = issues.filter((i) => i.severity === 'undetectable');
                    const hasErrors = errorIssues.length > 0;
                    const hasWarnings = warnIssues.length > 0 || unsupportedIssues.length > 0;

                    return (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[#cbd5e1]">
                          <div className="flex flex-wrap items-center gap-2">
                            {hasErrors ? (
                              <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
                            ) : hasWarnings ? (
                              <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
                            ) : (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            )}
                            <span>
                              {hasErrors
                                ? `Exported ${lastExport.filename} with ${errorIssues.length} error${errorIssues.length === 1 ? '' : 's'}`
                                : hasWarnings
                                  ? `Exported ${lastExport.filename} with warnings`
                                  : `Exported ${lastExport.filename}`}
                            </span>
                            <span aria-hidden="true" className="text-[#6b7280]">·</span>
                            <span className="font-mono tabular-nums text-[#9ca3af]">
                              {lastExport.pageCount} {lastExport.pageCount === 1 ? 'page' : 'pages'}
                            </span>
                            <span aria-hidden="true" className="text-[#6b7280]">·</span>
                            <span className="font-mono tabular-nums text-[#9ca3af]">
                              {formatBytes(lastExport.byteSize)}
                            </span>
                            <span aria-hidden="true" className="text-[#6b7280]">·</span>
                            <span className="font-mono tabular-nums text-[#9ca3af]">
                              {lastExport.geometry.widthMm} × {lastExport.geometry.heightMm} mm
                            </span>
                            <span aria-hidden="true" className="text-[#6b7280]">·</span>
                            <span className="font-mono tabular-nums text-[#9ca3af]">
                              {d.fontStatus && d.fontStatus.fallbackRasterizedRuns > 0
                                ? `Vector + ${d.fontStatus.fallbackRasterizedRuns} Unicode fallback`
                                : 'Vector · Selectable text'}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-[#7c8392]">
                            {lastExport.durationMs} ms
                          </span>
                        </div>

                        {(issues.length > 0 || d.fontStatus) && (
                          <details className="rounded-lg border border-white/[0.07] bg-[#141518] px-3 py-2 text-[11px]">
                            <summary className="cursor-pointer select-none font-medium text-[#d1d5db] hover:text-white">
                              Diagnostics · {errorIssues.length} error{errorIssues.length === 1 ? '' : 's'} ·{' '}
                              {warnIssues.length} warning{warnIssues.length === 1 ? '' : 's'} ·{' '}
                              {unsupportedIssues.length} unsupported · {undetectableIssues.length} unverifiable
                            </summary>
                            <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2 text-[#9ca3af]">
                              <div className="font-mono text-[10.5px] tabular-nums text-[#8e95a2]">
                                Margins: {d.marginsMm?.top ?? lastExport.geometry.marginMm.top} /{' '}
                                {d.marginsMm?.right ?? lastExport.geometry.marginMm.right} /{' '}
                                {d.marginsMm?.bottom ?? lastExport.geometry.marginMm.bottom} /{' '}
                                {d.marginsMm?.left ?? lastExport.geometry.marginMm.left} mm · Printable:{' '}
                                {d.printableWidthMm ?? lastExport.geometry.contentWidthMm} mm · Breaks:{' '}
                                {d.explicitBreaks} explicit / {d.preventedSplits} prevented /{' '}
                                {d.repeatedTableHeaders} thead repeated
                              </div>
                              {d.fontStatus && (
                                <div className="text-[11px] text-[#9ca3af]">
                                  Fonts: {d.fontStatus.embeddedBaseFonts.join(', ') || 'None'}
                                  {d.fontStatus.webFontsLoaded.length > 0
                                    ? ` · Web loaded: ${d.fontStatus.webFontsLoaded.join(', ')}`
                                    : ''}
                                  {d.fontStatus.failedWebFonts.length > 0
                                    ? ` · Failed: ${d.fontStatus.failedWebFonts.join(', ')}`
                                    : ''}
                                </div>
                              )}
                              {issues.map((item, idx) => (
                                <div key={`${item.category}-${idx}`} className="flex items-start gap-2">
                                  <span
                                    className={
                                      item.severity === 'error'
                                        ? 'shrink-0 font-mono text-[10px] uppercase text-rose-400'
                                        : item.severity === 'warning'
                                          ? 'shrink-0 font-mono text-[10px] uppercase text-amber-300'
                                          : item.severity === 'unsupported'
                                            ? 'shrink-0 font-mono text-[10px] uppercase text-[#a5b4fc]'
                                            : 'shrink-0 font-mono text-[10px] uppercase text-[#7c8392]'
                                    }
                                  >
                                    [{item.severity}]
                                  </span>
                                  <span className="text-[#cbd5e1]">
                                    {item.pageNumber ? `P${item.pageNumber}: ` : ''}
                                    {item.message}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
            )}
          </section>

          {/* Open-air 3-column feature strip matching Luma Tour */}
          <section className="grid grid-cols-1 gap-6 pt-2 sm:grid-cols-3">
            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-white">Zero dependencies</h2>
              <p className="text-xs leading-relaxed text-[#9ca3af]">
                Pure TypeScript PDF 1.4 writer with Adobe AFM font metrics and selectable vector text for browser and Node.js.
              </p>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-white">Logos & modern CSS</h2>
              <p className="text-xs leading-relaxed text-[#9ca3af]">
                Native inline SVG vector paths, rounded image embedding, CSS background images, flex/table layouts, and exact @page sizes.
              </p>
            </div>

            <div className="space-y-1.5">
              <h2 className="text-sm font-semibold text-white">Smart page breaks</h2>
              <p className="text-xs leading-relaxed text-[#9ca3af]">
                {previewState.result
                  ? `Row-safe slicing with automatic repeating headers (${previewState.result.diagnostics.repeatedTableHeaders} thead · ${previewState.result.diagnostics.preventedSplits} saved · ${previewState.result.diagnostics.averageFillPercent}% avg fill).`
                  : 'Row-safe slicing with automatic repeating table headers, orphan protection, and typed validation errors.'}
              </p>
            </div>
          </section>
      </div>

      {/* Right 350px Inspector Panel aligned flush with Hero */}
      <InspectorPanel
        config={config}
        onChange={onChangeConfig}
        onReset={onResetPreset}
        configError={previewState.error ? `${previewState.error.code}: ${previewState.error.message}` : null}
      />
    </div>
  );
}
