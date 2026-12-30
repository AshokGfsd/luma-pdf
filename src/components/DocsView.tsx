import { Check, Copy, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { API_OPTIONS, API_RECIPES, type ApiOptionDoc } from '../data/docs';

const CATEGORIES: Array<'All' | ApiOptionDoc['category']> = [
  'All',
  'Page',
  'Margins',
  'Pagination',
  'Header & Footer',
  'Export',
  'Errors',
];

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={label}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-white/[0.1] bg-[#23242a] px-2.5 py-1.5 text-[11px] font-medium text-white transition-colors hover:border-white/20"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

export function DocsView() {
  const [category, setCategory] = useState<'All' | ApiOptionDoc['category']>('All');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return API_OPTIONS.filter((item) => {
      const matchesCategory = category === 'All' || item.category === category;
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q);
      return matchesCategory && matchesQuery;
    });
  }, [category, query]);

  return (
    <div className="space-y-8">
      <div className="max-w-2xl space-y-2">
        <h1 className="text-[clamp(1.6rem,2.6vw,2.1rem)] font-semibold tracking-[-0.025em] text-white [text-wrap:balance]">
          API reference & recipes
        </h1>
        <p className="text-sm leading-relaxed text-[#9ca3af]">
          Complete TypeScript configuration options, pagination controls, error classes, and ready-to-copy frontend and Node.js integration patterns.
        </p>
      </div>

      {/* Install command bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#16171a] px-4 py-3.5">
        <div className="flex items-center gap-3 overflow-x-auto">
          <span className="text-xs text-[#8e95a2]">Install</span>
          <code className="font-mono text-xs text-[#f3f4f6]">npm install luma-pdf</code>
        </div>
        <CopyButton value="npm install luma-pdf" label="Copy npm install command" />
      </div>

      {/* Filter bar + search */}
      <section className="space-y-4">
        <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#141518] p-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={
                  category === cat
                    ? 'cursor-pointer whitespace-nowrap rounded-md bg-[#2a2c34] px-3 py-1.5 text-xs font-medium text-white transition-colors'
                    : 'cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium text-[#8e95a2] transition-colors hover:text-white'
                }
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280]" />
            <input
              type="search"
              aria-label="Search API options"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search options…"
              className="w-full rounded-lg border border-white/[0.1] bg-[#202126] py-2 pr-3 pl-9 text-xs text-white placeholder-[#6b7280] focus-visible:outline-2 focus-visible:outline-[#8b8ef8]"
            />
          </div>
        </div>

        {/* Options table */}
        <div className="overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#16171a]">
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] bg-[#191a1e] text-[#8e95a2]">
                <th className="px-4 py-3 font-medium">Option</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Default</th>
                <th className="px-4 py-3 font-medium">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#8e95a2]">
                    No options matched "{query}". Try clearing the search filter.
                  </td>
                </tr>
              ) : (
                filtered.map((opt) => (
                  <tr key={opt.name} className="transition-colors hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-[11.5px] font-medium whitespace-nowrap text-white">
                      {opt.name}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-[#a5b4fc]">
                      {opt.type}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] whitespace-nowrap text-[#9ca3af]">
                      {opt.defaultValue}
                    </td>
                    <td className="px-4 py-3 leading-relaxed text-[#cbd5e1]">
                      {opt.description}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Recipe cards */}
      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-white">Integration recipes</h2>
        <div className="grid gap-5 md:grid-cols-2">
          {API_RECIPES.map((recipe) => (
            <article
              key={recipe.title}
              className="flex flex-col rounded-2xl border border-white/[0.08] bg-[#16171a] p-5"
            >
              <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">{recipe.title}</h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#9ca3af]">{recipe.subtitle}</p>
                </div>
                <CopyButton value={recipe.code} label={`Copy ${recipe.title} code`} />
              </div>
              <pre className="flex-1 overflow-x-auto rounded-xl border border-white/[0.08] bg-[#111214] p-4 font-mono text-[11.5px] leading-relaxed text-[#d4d8e0]">
                <code>{recipe.code}</code>
              </pre>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
