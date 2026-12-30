import { Check, Copy, Download, FileText, Folder } from 'lucide-react';
import { useState } from 'react';
import { PACKAGE_FILES, PACKAGE_TOTAL_BYTES } from '../data/packageFiles';
import { downloadPackageZip } from '../utils/zipDownload';

export function PackageView() {
  const [selectedPath, setSelectedPath] = useState('package.json');
  const [copiedFile, setCopiedFile] = useState(false);
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [zipStatus, setZipStatus] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const selectedFile = PACKAGE_FILES.find((f) => f.path === selectedPath) ?? PACKAGE_FILES[0];
  const fileSizeKb = (PACKAGE_TOTAL_BYTES / 1024).toFixed(1);

  const handleCopyFile = async () => {
    await navigator.clipboard.writeText(selectedFile.content);
    setCopiedFile(true);
    setTimeout(() => setCopiedFile(false), 1600);
  };

  const handleCopyInstall = async () => {
    await navigator.clipboard.writeText('npm install luma-pdf');
    setCopiedInstall(true);
    setTimeout(() => setCopiedInstall(false), 1600);
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    setZipStatus(null);
    try {
      const info = await downloadPackageZip();
      setZipStatus(`Downloaded ${info.filename} (${(info.byteSize / 1024).toFixed(1)} KB)`);
    } finally {
      setDownloading(false);
    }
  };

  const groupedFolders = Array.from(new Set(PACKAGE_FILES.map((f) => f.folder)));

  return (
    <div className="space-y-7">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div className="space-y-2.5">
          <h1 className="text-[clamp(1.6rem,2.6vw,2.1rem)] font-semibold tracking-[-0.025em] text-white [text-wrap:balance]">
            luma-pdf package source
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#9ca3af]">
            <span>Package: luma-pdf</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">Version 1.0.0</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{PACKAGE_FILES.length} files</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{fileSizeKb} KB</span>
            <span aria-hidden="true">·</span>
            <span>MIT License</span>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownloadZip}
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#f3f4f6] px-4 py-2 text-xs font-semibold text-[#111214] transition-colors hover:bg-white active:scale-[0.98] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{downloading ? 'Packaging…' : 'Download source (.zip)'}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyInstall}
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/[0.12] bg-[#202227] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#2a2d34] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b8ef8]"
          >
            {copiedInstall ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedInstall ? 'Copied' : 'Copy npm command'}</span>
          </button>
        </div>
      </div>

      {zipStatus && (
        <div className="flex items-center gap-2 rounded-xl border border-white/[0.08] bg-[#16171a] px-4 py-2.5 text-xs text-[#d1d5db]">
          <Check className="h-3.5 w-3.5 text-emerald-400" />
          <span>{zipStatus}</span>
        </div>
      )}

      {/* 2-column file explorer */}
      <div className="grid overflow-hidden rounded-2xl border border-white/[0.08] bg-[#16171a] lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="border-b border-white/[0.07] bg-[#141518] lg:border-r lg:border-b-0">
          <div className="border-b border-white/[0.07] bg-[#191a1e] px-4 py-3 text-xs font-medium text-[#d1d5db]">
            Files
          </div>
          <nav aria-label="Package source files" className="max-h-[520px] space-y-3 overflow-y-auto p-3">
            {groupedFolders.map((folder) => {
              const items = PACKAGE_FILES.filter((f) => f.folder === folder);
              return (
                <div key={folder || 'root'} className="space-y-0.5">
                  {folder && (
                    <div className="flex items-center gap-1.5 px-2 py-1 font-mono text-[11px] text-[#7c8392]">
                      <Folder className="h-3 w-3 shrink-0" />
                      <span>{folder}/</span>
                    </div>
                  )}
                  {items.map((file) => {
                    const active = file.path === selectedFile.path;
                    return (
                      <button
                        key={file.path}
                        type="button"
                        onClick={() => setSelectedPath(file.path)}
                        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-[11.5px] transition-colors ${
                          active
                            ? 'bg-[#26282f] text-white'
                            : 'text-[#9ca3af] hover:bg-white/[0.04] hover:text-white'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2 truncate">
                          <FileText className="h-3.5 w-3.5 shrink-0 text-[#7c8392]" />
                          <span className="truncate">{file.name}</span>
                        </span>
                        <span className="shrink-0 text-[10px] tabular-nums text-[#6b7280]">
                          {(file.content.length / 1024).toFixed(1)}k
                        </span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </nav>
        </div>

        <div className="min-w-0 flex flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.07] bg-[#191a1e] px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2 font-mono text-xs text-white">
              <span className="truncate">{selectedFile.path}</span>
              <span className="text-[#6b7280]">·</span>
              <span className="shrink-0 text-[11px] tabular-nums text-[#8e95a2]">
                {selectedFile.content.split('\n').length} lines
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopyFile}
              aria-label={`Copy ${selectedFile.path}`}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#23242a] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:border-white/20"
            >
              {copiedFile ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedFile ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="max-h-[520px] flex-1 overflow-auto bg-[#111214] p-4 font-mono text-[11.5px] leading-relaxed text-[#d4d8e0]">
            <code>{selectedFile.content}</code>
          </pre>
        </div>
      </div>

      {/* Build & publish steps card */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#16171a] p-5">
        <h2 className="text-sm font-semibold text-white">Build & publish workflow</h2>
        <p className="mt-1 text-xs text-[#9ca3af]">
          Extract the downloaded archive locally and run these commands to typecheck, test, bundle ESM/CJS + .d.ts definitions, and publish to npm.
        </p>
        <pre className="mt-4 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111214] p-4 font-mono text-[11.5px] leading-relaxed text-[#d4d8e0]">
          <code>{`unzip luma-pdf-1.0.0.zip && cd luma-pdf
npm install
npm run typecheck
npm test
npm run build
npm publish --access public`}</code>
        </pre>
      </section>
    </div>
  );
}
