import { useEffect, useState } from 'react';
import { Copy, Download, Check } from 'lucide-react';
import { api } from '../api/client';
import type { DocsBundle } from '../types';

interface Props {
  repoId: string;
  repoName: string;
}

type DocTab = 'readme' | 'architecture' | 'apiReference' | 'onboarding';

const TABS: Array<{ key: DocTab; label: string; filename: string }> = [
  { key: 'readme', label: 'README.md', filename: 'README.generated.md' },
  { key: 'architecture', label: 'Architecture & Mermaid', filename: 'ARCHITECTURE.md' },
  { key: 'apiReference', label: 'API / Symbol Reference', filename: 'API_REFERENCE.md' },
  { key: 'onboarding', label: 'Onboarding Guide', filename: 'ONBOARDING.md' },
];

export function DocsPage({ repoId, repoName }: Props) {
  const [docs, setDocs] = useState<DocsBundle | null>(null);
  const [tab, setTab] = useState<DocTab>('readme');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api
      .getDocs(repoId)
      .then(setDocs)
      .catch(() => setDocs(null));
  }, [repoId]);

  const currentContent = docs ? docs[tab] : '';
  const currentMeta = TABS.find((t) => t.key === tab)!;

  const handleCopy = async () => {
    if (!currentContent) return;
    await navigator.clipboard.writeText(currentContent);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownload = () => {
    const blob = new Blob([currentContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${repoName.replace(/[^a-zA-Z0-9_-]/g, '_')}-${currentMeta.filename}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-3.5 py-2 text-xs font-display-mono font-bold cursor-pointer ${
                tab === t.key
                  ? 'bg-sky-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleCopy}
            disabled={!currentContent}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono font-semibold text-slate-700 hover:border-sky-500 cursor-pointer"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            onClick={handleDownload}
            disabled={!currentContent}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-mono font-semibold text-white hover:bg-slate-800 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export .md
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
        {!docs ? (
          <div className="text-sm text-slate-500">Generating repository documentation...</div>
        ) : (
          <pre className="whitespace-pre-wrap font-mono text-xs leading-6 text-slate-800 bg-slate-50 border border-slate-200 rounded-xl p-5 overflow-x-auto">
            {currentContent}
          </pre>
        )}
      </div>
    </div>
  );
}
