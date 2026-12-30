import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  analyzeCustomHtml,
  buildCustomHtmlDocument,
  CUSTOM_HTML_STARTERS,
} from '../lib/pagelock/customHtml';
import type { PdfConfig, ResolvedPageGeometry } from '../lib/pagelock/types';

interface CustomHtmlEditorProps {
  html: string;
  onChangeHtml: (next: string) => void;
  config: PdfConfig;
  geometry: ResolvedPageGeometry;
  maxDisplayWidth: number;
  zoom: number;
  includeStudioChrome: boolean;
  onToggleStudioChrome: () => void;
}

export function CustomHtmlEditor({
  html,
  onChangeHtml,
  config,
  geometry,
  maxDisplayWidth,
  zoom,
  includeStudioChrome,
  onToggleStudioChrome,
}: CustomHtmlEditorProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const naturalWidthPx = Math.max(240, geometry.widthPx);
  const naturalHeightPx = Math.max(280, geometry.heightPx);
  const [measuredHeightPx, setMeasuredHeightPx] = useState<number>(naturalHeightPx);

  const diagnostics = useMemo(
    () => analyzeCustomHtml(html, config, includeStudioChrome),
    [html, config, includeStudioChrome],
  );

  const previewDoc = useMemo(() => {
    try {
      return buildCustomHtmlDocument(html, config, false, includeStudioChrome);
    } catch {
      return '';
    }
  }, [html, config, includeStudioChrome]);

  const measureIframeHeight = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    try {
      const doc = iframe.contentDocument;
      if (!doc) return;
      const docHeight = Math.max(
        doc.documentElement?.scrollHeight ?? 0,
        doc.body?.scrollHeight ?? 0,
        naturalHeightPx,
      );
      setMeasuredHeightPx(Math.ceil(docHeight));
    } catch {
      setMeasuredHeightPx(naturalHeightPx);
    }
  }, [naturalHeightPx]);

  useEffect(() => {
    setMeasuredHeightPx(naturalHeightPx);
  }, [naturalHeightPx, previewDoc]);

  const targetMax = Math.max(220, Math.min(maxDisplayWidth, 680 * zoom));
  const iframeScale = naturalWidthPx > targetMax ? targetMax / naturalWidthPx : Math.min(1, zoom);
  const displayWidthPx = Math.round(naturalWidthPx * iframeScale);
  const displayHeightPx = Math.round(measuredHeightPx * iframeScale);

  // Subtle single-page vs multi-page break markers
  const estimatedPages = Math.max(1, Math.ceil((measuredHeightPx - naturalHeightPx * 0.04) / naturalHeightPx));
  const breakGuidesPx = useMemo(() => {
    const guides: number[] = [];
    for (let i = 1; i < estimatedPages; i++) {
      guides.push(Math.round(i * naturalHeightPx * iframeScale));
    }
    return guides;
  }, [estimatedPages, naturalHeightPx, iframeScale]);

  return (
    <div className="w-full space-y-5">
      {/* Editor card */}
      <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-[#111214]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#18191d] px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] font-medium text-[#d1d5db]">custom.html</span>
            <button
              type="button"
              aria-pressed={includeStudioChrome}
              onClick={onToggleStudioChrome}
              className={
                includeStudioChrome
                  ? 'cursor-pointer whitespace-nowrap rounded-md border border-[#8b8ef8] bg-[#8b8ef8]/15 px-2 py-0.5 text-[11px] font-medium text-white transition-colors'
                  : 'cursor-pointer whitespace-nowrap rounded-md border border-white/[0.1] bg-[#202126] px-2 py-0.5 text-[11px] font-medium text-[#9ca3af] transition-colors hover:border-white/20 hover:text-white'
              }
            >
              Add header/footer
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#141518] p-0.5">
            {CUSTOM_HTML_STARTERS.map((starter) => (
              <button
                key={starter.id}
                type="button"
                onClick={() => onChangeHtml(starter.html)}
                className="cursor-pointer whitespace-nowrap rounded-md px-2 py-1 text-[11px] font-medium text-[#9ca3af] transition-colors hover:bg-[#2a2c34] hover:text-white"
              >
                {starter.label}
              </button>
            ))}
          </div>
        </div>
        <textarea
          aria-label="Custom HTML and CSS input"
          spellCheck={false}
          value={html}
          onChange={(e) => onChangeHtml(e.target.value)}
          rows={11}
          placeholder="Paste your HTML and <style> CSS here…"
          className="w-full resize-y bg-[#111214] p-3.5 font-mono text-[11.5px] leading-relaxed text-[#d4d8e0] placeholder-[#6b7280] focus:outline-none"
        />
      </div>

      {/* Live diagnostics bar */}
      <div className="space-y-1.5 rounded-xl border border-white/[0.07] bg-[#16171a] px-3.5 py-2.5">
        {diagnostics.map((d, idx) => (
          <div key={`${d.level}-${idx}`} className="flex items-start gap-2 text-[11px]">
            {d.level === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            ) : d.level === 'warn' ? (
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : (
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8b8ef8]" />
            )}
            <span
              className={
                d.level === 'warn'
                  ? 'text-amber-200'
                  : d.level === 'ok'
                    ? 'text-[#cbd5e1]'
                    : 'text-[#9ca3af]'
              }
            >
              {d.message}
            </span>
          </div>
        ))}
      </div>

      {/* Full-height exact-width live iframe preview (no inner scrollbar clipping) */}
      {previewDoc && (
        <div className="flex flex-col items-center gap-2">
          <div
            className="flex w-full flex-wrap items-center justify-between gap-2 px-0.5 font-mono text-[11px] tabular-nums text-[#7c8392]"
            style={{ maxWidth: displayWidthPx }}
          >
            <span>
              {includeStudioChrome ? 'Preview with header/footer' : 'Verbatim HTML preview'}
            </span>
            <span>
              {geometry.widthMm} × {geometry.heightMm} mm · {estimatedPages}{' '}
              {estimatedPages === 1 ? 'page' : 'pages'} · {Math.round(iframeScale * 100)}%
            </span>
          </div>
          <div
            data-testid="custom-html-preview-frame"
            className="relative overflow-hidden rounded-sm border border-white/[0.14] bg-white"
            style={{ width: `${displayWidthPx}px`, height: `${displayHeightPx}px` }}
          >
            <iframe
              ref={iframeRef}
              title="Exact-sized custom HTML PDF preview"
              sandbox="allow-same-origin"
              scrolling="no"
              onLoad={measureIframeHeight}
              srcDoc={previewDoc}
              className="origin-top-left border-0 bg-white"
              style={{
                width: `${naturalWidthPx}px`,
                height: `${measuredHeightPx}px`,
                transform: `scale(${iframeScale})`,
              }}
            />
            {breakGuidesPx.map((topPx, i) => (
              <div
                key={topPx}
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#8b8ef8]/80"
                style={{ top: `${topPx}px` }}
              >
                <span className="absolute right-2 -top-2.5 bg-white px-1.5 font-mono text-[9px] text-[#4f46e5]">
                  Page {i + 2}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
