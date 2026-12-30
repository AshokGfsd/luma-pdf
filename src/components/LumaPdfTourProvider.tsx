import type { TourStep } from 'luma-tour';
import { TourProvider } from 'luma-tour/react';
import type { ReactNode } from 'react';

const TOUR_STEPS: TourStep[] = [
  {
    id: 'export-pdf',
    target: '[data-tour="export-pdf"]',
    title: 'One-click vector PDF',
    description:
      'Exports crisp, tiny, 100% selectable PDFs with zero dependencies directly from the browser or Node.js.',
    placement: 'bottom-end',
  },
  {
    id: 'mode-switch',
    target: '[data-tour="mode-switch"]',
    title: 'Template or Custom HTML',
    description:
      'Switch between ready document presets or paste full HTML/CSS with @page rules, inline SVGs, and logos.',
    placement: 'bottom-start',
  },
  {
    id: 'stage-actions',
    target: '[data-tour="stage-actions"]',
    title: 'Vector print & HTML export',
    description:
      'Open the exact-CSS browser print dialog or download standalone print-safe HTML anytime.',
    placement: 'bottom-end',
  },
  {
    id: 'inspector-panel',
    target: '[data-tour="inspector-panel"]',
    title: 'Lock exact page bounds',
    description:
      'Tune A4, Letter, or custom sizes, margins, pagination rules, and copy ready Browser, Node.js, or Express code.',
    placement: 'left-start',
  },
  {
    id: 'package-nav',
    target: () => {
      const desktop = document.querySelector<HTMLElement>('[data-tour="package-nav"]');
      if (desktop && desktop.offsetParent !== null) return desktop;
      return document.querySelector<HTMLElement>('[data-tour="package-nav-mobile"]');
    },
    title: 'Download ready npm package',
    description:
      'Inspect every source file in the package viewer and grab the MIT-licensed luma-pdf .zip archive.',
    placement: 'bottom',
  },
];

export function LumaPdfTourProvider({ children }: { children: ReactNode }) {
  return (
    <TourProvider
      id="luma-pdf-studio-tour"
      steps={TOUR_STEPS}
      theme={{
        name: 'spectral',
        mode: 'dark',
        surfaceBg: '#1e1f22',
        surfaceBorder: 'rgba(255, 255, 255, 0.1)',
        titleColor: '#f5f6f8',
        textColor: '#d0d3da',
        mutedColor: '#8e95a2',
        accentColor: '#f5f6f8',
        buttonBg: '#32343a',
        buttonHoverBg: '#3f424a',
        buttonText: '#f5f6f8',
        secondaryButtonBg: 'transparent',
        secondaryButtonText: '#cbd5e1',
        radius: 16,
        ringColor: '#9b9df9',
        ringWidth: 2,
        ringPadding: 4,
        ringGlow: true,
        ringPulse: false,
        glowEnabled: true,
        glowPreset: 'spectral',
      }}
      progressStyle="dots"
      showClose
      showBack
      showSkip={false}
      rememberCompletion={false}
      offset={14}
      ariaLabel="Luma PDF guided tour"
      labels={{
        next: 'Next',
        back: 'Back',
        done: 'Done',
      }}
      skipMissingTargets
    >
      {children}
    </TourProvider>
  );
}
