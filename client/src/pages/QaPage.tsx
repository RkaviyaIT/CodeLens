import { Fragment, useEffect, useState } from 'react';
import { Send, Bot, Sparkles, FileCode2 } from 'lucide-react';
import { api } from '../api/client';
import type { QaResponse, Repository, SourceCitation } from '../types';

interface Props {
  repository: Repository;
  llmConfigured: boolean;
  llmModel: string | null;
  onOpenFile: (filePath: string, startLine?: number, endLine?: number) => void;
}

interface ChatTurn {
  question: string;
  answer: string;
  mode: 'llm-grounded' | 'deterministic-grounded';
  modelUsed: string | null;
  citations: SourceCitation[];
  graphContext: Array<{ source: string; target: string; edgeType: string; line: number }>;
}

const QUICK_QUESTIONS = [
  'Summarize the overall architecture and entry points',
  'Which modules have circular dependencies or high coupling?',
  'How does payment or billing calculation work?',
  'What unused imports, dead functions, or orphan files exist?',
];

export function QaPage({ repository, llmConfigured, llmModel, onOpenFile }: Props) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatTurn[]>([]);

  useEffect(() => {
    api
      .getQaHistory(repository.id)
      .then((res) => {
        setTurns(
          res.history
            .slice()
            .reverse()
            .map((h) => ({
              question: h.question,
              answer: h.answer,
              mode: h.mode,
              modelUsed: null,
              citations: h.citations || [],
              graphContext: [],
            }))
        );
      })
      .catch(() => setTurns([]));
  }, [repository.id]);

  const ask = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed || loading) return;
    setQuestion('');
    setLoading(true);
    setError(null);
    try {
      const res: QaResponse = await api.askQuestion(repository.id, trimmed);
      setTurns((prev) => [...prev, res]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const renderWithClickableCitations = (text: string) => {
    const regex = /\[([^\]:\s]+):(\d+)(?:-(\d+))?\]/g;
    const parts: Array<string | { raw: string; file: string; start: number; end: number }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(text.slice(lastIndex, match.index));
      }
      parts.push({
        raw: match[0],
        file: match[1],
        start: Number(match[2]),
        end: Number(match[3] || match[2]),
      });
      lastIndex = match.index + match[0].length;
    }
    if (lastIndex < text.length) parts.push(text.slice(lastIndex));

    return parts.map((p, idx) =>
      typeof p === 'string' ? (
        <Fragment key={idx}>{p}</Fragment>
      ) : (
        <button
          key={idx}
          onClick={() => onOpenFile(p.file, p.start, p.end)}
          className="inline-flex items-center gap-1 mx-0.5 rounded bg-sky-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-800 hover:bg-sky-200 cursor-pointer"
        >
          {p.raw}
        </button>
      )
    );
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12 items-start">
      <div className="lg:col-span-8 flex flex-col rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden h-[640px]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-600 text-white">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">Evidence-Grounded Code Q&amp;A</div>
              <div className="font-mono text-[11px] text-slate-500">
                {repository.name} ·{' '}
                {llmConfigured ? `LLM (${llmModel})` : 'Deterministic Grounded Retrieval'}
              </div>
            </div>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
              llmConfigured
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-sky-100 text-sky-700'
            }`}
          >
            {llmConfigured ? 'LLM + Citations' : 'No-Key Grounded'}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-slate-100 px-5 py-2.5 bg-slate-50/50">
          {QUICK_QUESTIONS.map((qq) => (
            <button
              key={qq}
              onClick={() => void ask(qq)}
              disabled={loading}
              className="rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-mono text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
            >
              {qq}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {turns.length === 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
              Ask any question about <strong>{repository.name}</strong>. Answers are retrieved from
              the indexed AST chunks, dependency edges, and computed findings—and every claim is
              linked to verifiable source lines.
            </div>
          )}

          {turns.map((t, idx) => (
            <div key={idx} className="space-y-3">
              <div className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl rounded-br-xs bg-sky-600 px-4 py-2.5 text-sm text-white">
                  {t.question}
                </div>
              </div>
              <div className="rounded-2xl rounded-bl-xs border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
                  <span className="flex items-center gap-1 font-semibold text-sky-700">
                    <Sparkles className="h-3.5 w-3.5" />
                    CodeLens ({t.mode})
                  </span>
                  {t.modelUsed && <span>{t.modelUsed}</span>}
                </div>
                <div className="text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                  {renderWithClickableCitations(t.answer)}
                </div>

                {t.citations.length > 0 && (
                  <div className="pt-2 border-t border-slate-200">
                    <div className="font-mono text-[10px] font-bold uppercase text-slate-500 mb-1.5">
                      Retrieved Source Citations
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {t.citations.map((c, cIdx) => (
                        <button
                          key={cIdx}
                          onClick={() => onOpenFile(c.filePath, c.startLine, c.endLine)}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-700 hover:border-sky-400 hover:text-sky-700 cursor-pointer"
                        >
                          <FileCode2 className="h-3 w-3 text-sky-600" />
                          {c.filePath}:{c.startLine}-{c.endLine}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}

          {loading && (
            <div className="text-xs font-mono text-slate-500 animate-pulse">
              Retrieving code chunks, dependency edges, and synthesizing grounded response...
            </div>
          )}
          {error && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
              {error}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(question);
          }}
          className="flex gap-2 border-t border-slate-200 p-3 bg-white"
        >
          <input
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask about dependencies, flows, functions, or risks..."
            className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || !question.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-xs font-display-mono font-bold uppercase text-white hover:bg-sky-700 disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            Ask
          </button>
        </form>
      </div>

      <div className="lg:col-span-4 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="font-display-mono text-xs font-bold uppercase tracking-wider text-slate-700 mb-3">
            Indexed Retrieval Context
          </h3>
          <div className="space-y-2 text-xs font-mono">
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Files indexed</span>
              <span className="font-bold text-slate-900">{repository.metrics.totalFiles}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Functions mapped</span>
              <span className="font-bold text-slate-900">{repository.metrics.totalFunctions}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100">
              <span className="text-slate-500">Classes mapped</span>
              <span className="font-bold text-slate-900">{repository.metrics.totalClasses}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-500">Dependency edges</span>
              <span className="font-bold text-slate-900">{repository.metrics.totalEdges}</span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs text-xs text-slate-600 space-y-2">
          <div className="font-display-mono font-bold uppercase tracking-wider text-slate-700">
            Citation Verification
          </div>
          <p>
            Every inline citation like <code className="font-mono text-sky-700">[file:L1-L20]</code>{' '}
            is checked against indexed files in SQLite. Click any citation badge to inspect the
            exact lines in the Code Viewer.
          </p>
        </div>
      </div>
    </div>
  );
}
