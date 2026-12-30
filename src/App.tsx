import { useTour } from 'luma-tour/react';
import { useEffect, useRef, useState } from 'react';
import { DocsView } from './components/DocsView';
import { LumaPdfTourProvider } from './components/LumaPdfTourProvider';
import { PackageView } from './components/PackageView';
import { PlaygroundView } from './components/PlaygroundView';
import { PresetsView } from './components/PresetsView';
import { DOCUMENT_PRESETS } from './data/presets';
import { DEFAULT_CONFIG } from './lib/pagelock/geometry';
import type { DocumentPreset, PdfConfig } from './lib/pagelock/types';
import { downloadPackageZip } from './utils/zipDownload';

type PageRoute = 'playground' | 'presets' | 'docs' | 'package';

const NAV_ITEMS: Array<{ id: PageRoute; label: string }> = [
  { id: 'playground', label: 'Playground' },
  { id: 'presets', label: 'Presets' },
  { id: 'docs', label: 'API Docs' },
  { id: 'package', label: 'Package' },
];

function buildConfigForPreset(preset: DocumentPreset): PdfConfig {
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

function AppShell() {
  const [route, setRoute] = useState<PageRoute>('playground');
  const [activePreset, setActivePreset] = useState<DocumentPreset>(DOCUMENT_PRESETS[0]);
  const [config, setConfig] = useState<PdfConfig>(() => buildConfigForPreset(DOCUMENT_PRESETS[0]));
  const [zipBusy, setZipBusy] = useState(false);
  const pendingTourRef = useRef(false);
  const tour = useTour();

  useEffect(() => {
    if (route === 'playground' && pendingTourRef.current) {
      pendingTourRef.current = false;
      const timer = window.setTimeout(() => {
        tour.reset();
        tour.start(0);
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [route, tour]);

  const handleSelectPreset = (preset: DocumentPreset) => {
    setActivePreset(preset);
    setConfig(buildConfigForPreset(preset));
    setRoute('playground');
  };

  const handleResetPreset = () => {
    setConfig(buildConfigForPreset(activePreset));
  };

  const handleStartTour = () => {
    if (route !== 'playground') {
      pendingTourRef.current = true;
      setRoute('playground');
      return;
    }
    tour.reset();
    tour.start(0);
  };

  const handleFooterDownload = async () => {
    setZipBusy(true);
    try {
      await downloadPackageZip();
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div className="min-h-screen overflow-x-clip bg-[#111214] text-[#f3f4f6]">
      {/* Sticky 3-zone header matching Luma Tour */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#111214]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-6 px-5 py-3.5 sm:gap-8 sm:px-8">
          <button
            type="button"
            onClick={() => setRoute('playground')}
            className="shrink-0 cursor-pointer whitespace-nowrap text-base font-semibold tracking-[-0.02em] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
          >
            Luma PDF
          </button>

          <nav aria-label="Primary navigation" className="hidden items-center gap-7 sm:flex">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                data-tour={item.id === 'package' ? 'package-nav' : undefined}
                onClick={() => setRoute(item.id)}
                className={`shrink-0 cursor-pointer whitespace-nowrap text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8] ${
                  route === item.id ? 'text-white' : 'text-[#9ca3af] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={handleStartTour}
            className="shrink-0 cursor-pointer whitespace-nowrap rounded-lg bg-[#2a2c34] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#363943] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
          >
            Start Tour
          </button>
        </div>
      </header>

      {/* Compact mobile nav strip */}
      <nav
        aria-label="Mobile navigation"
        className="flex items-center justify-between border-b border-white/[0.06] bg-[#131418] px-5 py-2 sm:hidden"
      >
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            data-tour={item.id === 'package' ? 'package-nav-mobile' : undefined}
            onClick={() => setRoute(item.id)}
            className={`shrink-0 cursor-pointer whitespace-nowrap text-xs font-medium transition-colors ${
              route === item.id ? 'text-white' : 'text-[#8e95a2]'
            }`}
          >
            {item.label}
          </button>
        ))}
      </nav>

      <main className="mx-auto max-w-[1360px] px-5 py-7 sm:px-8 sm:py-9">
        {route === 'playground' && (
          <PlaygroundView
            presetName={activePreset.name}
            blocks={activePreset.blocks}
            config={config}
            onChangeConfig={setConfig}
            onResetPreset={handleResetPreset}
            onOpenPresets={() => setRoute('presets')}
          />
        )}
        {route === 'presets' && (
          <PresetsView activePresetId={activePreset.id} onSelectPreset={handleSelectPreset} />
        )}
        {route === 'docs' && <DocsView />}
        {route === 'package' && <PackageView />}
      </main>

      <footer className="mt-10 border-t border-white/[0.07]">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-5 py-5 text-xs text-[#7c8392] sm:px-8">
          <span>Luma PDF — MIT Licensed npm package</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={handleFooterDownload}
              disabled={zipBusy}
              className="cursor-pointer transition-colors hover:text-white disabled:opacity-50"
            >
              {zipBusy ? 'Preparing…' : 'Download .zip'}
            </button>
            <button
              type="button"
              onClick={() => setRoute('docs')}
              className="cursor-pointer transition-colors hover:text-white"
            >
              Documentation
            </button>
            <button
              type="button"
              onClick={() => setRoute('package')}
              className="cursor-pointer transition-colors hover:text-white"
            >
              Package
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function App() {
  return (
    <LumaPdfTourProvider>
      <AppShell />
    </LumaPdfTourProvider>
  );
}
