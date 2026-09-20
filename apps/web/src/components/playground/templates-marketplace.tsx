'use client';

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon, SearchIcon, SparkleIcon, cx } from '@/components/ui/icons';

/**
 * The template marketplace (§ templates section).
 *
 * A full-screen overlay in the shape of the reference design: category rail on
 * the left, search up top, and a grid of template cards on the right. Picking
 * a card scaffolds a new code workspace from that template — the same ids the
 * toolbar's old dropdown used, so the scaffolder is unchanged.
 *
 * Categories beyond the first few are display-only for now: their cards exist
 * in the grid, and picking any card still creates a real workspace.
 */

interface TemplateCard {
  id: string;
  name: string;
  /** One-line description shown on the card. */
  description: string;
  categories: string[];
  /** Accent for the card's placeholder art. */
  accent: string;
  badge?: string;
}

const CATEGORIES: { id: string; label: string; badge?: string; group?: boolean }[] = [
  { id: 'all', label: 'All templates' },
  { id: 'ai', label: 'AI Accelerated', badge: 'New' },
  { id: 'use-cases', label: 'Use cases' },
  { id: 'workshops', label: 'Meetings & workshops', group: true },
  { id: 'ideation', label: 'Ideation & brainstorming', group: true },
  { id: 'research', label: 'Research & design', group: true },
  { id: 'agile', label: 'Agile workflows', group: true },
  { id: 'strategy', label: 'Strategy & planning', group: true },
  { id: 'diagramming', label: 'Diagramming & mapping', group: true },
  { id: 'presentations', label: 'Presentations & slides', group: true },
  { id: 'wireframing', label: 'Wireframing & prototyping', group: true },
];

const TEMPLATES: TemplateCard[] = [
  {
    id: 'blank',
    name: 'Blank workspace',
    description: 'Start from an empty canvas and build it up yourself.',
    categories: ['all', 'use-cases'],
    accent: '#8a7f6d',
  },
  {
    id: 'web',
    name: 'Web page starter',
    description: 'HTML, CSS and JS scaffolded and ready to run live.',
    categories: ['all', 'wireframing', 'research'],
    accent: '#3d7fbf',
  },
  {
    id: 'node',
    name: 'Node.js service',
    description: 'A runnable Node project with a live terminal.',
    categories: ['all', 'agile', 'use-cases'],
    accent: '#4a8b5c',
  },
  {
    id: 'python',
    name: 'Python notebook',
    description: 'Python workspace for data work and quick scripts.',
    categories: ['all', 'research', 'ai'],
    accent: '#c9713f',
    badge: 'Blueprint',
  },
  {
    id: 'java',
    name: 'Java project',
    description: 'Classic Java scaffold with a compile-and-run loop.',
    categories: ['all', 'agile'],
    accent: '#b0563f',
  },
  {
    id: 'cpp',
    name: 'C++ workspace',
    description: 'Systems sandbox with fast compile cycles.',
    categories: ['all', 'strategy'],
    accent: '#6b4fb8',
  },
  {
    id: 'sql',
    name: 'SQL playground',
    description: 'Query editor against a scratch database.',
    categories: ['all', 'diagramming', 'ai'],
    accent: '#2f6fb0',
    badge: 'Blueprint',
  },
  {
    id: 'ai-brainstorm',
    name: 'AI brainstorms with you',
    description: 'Prompts, stickies and an AI summary waiting at the end.',
    categories: ['all', 'ai', 'ideation'],
    accent: '#8b5fb8',
    badge: 'New',
  },
  {
    id: 'retro',
    name: 'Sprint retrospective',
    description: 'Keep / drop / try columns with a dot-vote finish.',
    categories: ['all', 'workshops', 'agile'],
    accent: '#2f8f83',
  },
  {
    id: 'kickoff',
    name: 'Project kickoff',
    description: 'Goals, roles, risks and a first timeline in one board.',
    categories: ['all', 'strategy', 'workshops'],
    accent: '#c9a227',
  },
  {
    id: 'flowchart',
    name: 'Process flowchart',
    description: 'Decision shapes and connectors, ready to wire up.',
    categories: ['all', 'diagramming'],
    accent: '#b5427f',
  },
  {
    id: 'roadmap',
    name: 'Roadmap tracking',
    description: 'Quarters, swimlanes and status at a glance.',
    categories: ['all', 'strategy', 'presentations'],
    accent: '#5f6b5a',
    badge: 'Blueprint',
  },
];

/**
 * Deterministic placeholder art: a few soft rectangles that read as a board
 * thumbnail without shipping a single image byte.
 */
function CardArt({ accent, name }: { accent: string; name: string }) {
  return (
    <div
      className="relative h-32 overflow-hidden rounded-lg"
      style={{ background: `linear-gradient(135deg, ${accent}22, ${accent}44)` }}
      aria-hidden
    >
      <div className="absolute top-4 left-4 h-10 w-16 rounded-md bg-white/80 shadow-sm" />
      <div className="absolute top-8 left-24 h-14 w-20 rounded-md bg-white/60 shadow-sm" />
      <div className="absolute bottom-4 left-6 h-8 w-24 rounded-md bg-white/70 shadow-sm" />
      <div className="absolute right-5 bottom-6 flex h-9 w-9 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ backgroundColor: accent }}>
        {name.slice(0, 1)}
      </div>
    </div>
  );
}

export function TemplatesMarketplace({
  onClose,
  onPickTemplate,
}: {
  onClose: () => void;
  /** Called with the template id to scaffold a workspace from. */
  onPickTemplate: (template: string) => void;
}) {
  const [category, setCategory] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  // Escape closes; the canvas underneath stays interactive otherwise.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TEMPLATES.filter((template) => {
      const inCategory = category === 'all' || template.categories.includes(category);
      const inQuery = !q || template.name.toLowerCase().includes(q) || template.description.toLowerCase().includes(q);
      return inCategory && inQuery;
    });
  }, [category, query]);

  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 sm:p-8" role="dialog" aria-modal="true" aria-label="Template gallery">
      <button type="button" aria-label="Close template gallery" tabIndex={-1} className="absolute inset-0 bg-[rgb(28_26_24/0.45)] backdrop-blur-[2px]" onClick={onClose} />

      <div className="panel-chrome animate-pop relative flex h-full max-h-[42rem] w-full max-w-6xl overflow-hidden">
        {/* ---- category rail ---- */}
        <nav className="hidden w-60 shrink-0 overflow-y-auto border-r border-[var(--color-chrome-border)] p-4 chrome-scroll sm:block" aria-label="Template categories">
          <ul className="flex flex-col gap-0.5">
            {CATEGORIES.map((entry) =>
              entry.group ? (
                <li key={entry.id}>
                  <button
                    type="button"
                    className={cx(
                      'w-full rounded-md px-3 py-2 text-left text-[13px] text-[var(--color-chrome-muted)] transition-colors hover:bg-[var(--color-chrome-hover)]',
                      category === entry.id && 'bg-[var(--color-chrome-hover)] text-[var(--color-chrome-text)]',
                    )}
                    onClick={() => setCategory(entry.id)}
                  >
                    {entry.label}
                  </button>
                </li>
              ) : (
                <li key={entry.id} className={entry.id === 'use-cases' ? 'pt-4' : ''}>
                  <button
                    type="button"
                    className={cx(
                      'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] font-medium transition-colors hover:bg-[var(--color-chrome-hover)]',
                      category === entry.id ? 'bg-[var(--color-chrome-hover)] text-[var(--color-chrome-text)]' : 'text-[var(--color-chrome-text)]',
                    )}
                    onClick={() => setCategory(entry.id)}
                  >
                    {entry.id === 'ai' ? <SparkleIcon size={14} /> : null}
                    {entry.label}
                    {entry.badge ? <span className="badge badge-info ml-1">{entry.badge}</span> : null}
                  </button>
                </li>
              ),
            )}
          </ul>
        </nav>

        {/* ---- main pane ---- */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 border-b border-[var(--color-chrome-border)] px-5 py-4">
            <div className="relative flex-1">
              <span className="absolute top-1/2 left-3 -translate-y-1/2 text-[var(--color-chrome-muted)]">
                <SearchIcon size={15} />
              </span>
              <input
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search templates by name or category"
                className="w-full rounded-lg border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] py-2.5 pr-3 pl-9 text-[13px] text-[var(--color-chrome-text)] outline-none placeholder:text-[var(--color-chrome-muted)] focus:border-[var(--color-accent)]"
                autoFocus
              />
            </div>
            <button
              type="button"
              className="rounded-md p-1.5 text-[var(--color-chrome-muted)] transition-colors hover:bg-[var(--color-chrome-hover)] hover:text-[var(--color-chrome-text)]"
              onClick={onClose}
              aria-label="Close"
            >
              <CloseIcon size={18} />
            </button>
          </div>

          <div className="chrome-scroll flex-1 overflow-y-auto px-5 py-5">
            <h2 className="text-xl font-semibold text-[var(--color-chrome-text)]">
              {CATEGORIES.find((entry) => entry.id === category)?.label ?? 'All templates'}
            </h2>

            {filtered.length === 0 ? (
              <p className="mt-10 text-center text-sm text-[var(--color-chrome-muted)]">
                No templates match “{query}”.
              </p>
            ) : (
              <div className="mt-4 grid grid-cols-1 gap-4 pb-4 sm:grid-cols-2 lg:grid-cols-3">
                {filtered.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className="group flex flex-col rounded-xl border border-[var(--color-chrome-border)] bg-[var(--color-chrome)] p-3 text-left transition-shadow hover:shadow-md"
                    onClick={() => onPickTemplate(template.id)}
                  >
                    <div className="relative">
                      <CardArt accent={template.accent} name={template.name} />
                      {template.badge ? (
                        <span className="absolute top-2 right-2 badge badge-info">{template.badge}</span>
                      ) : null}
                    </div>
                    <p className="mt-3 text-sm font-semibold text-[var(--color-chrome-text)]">{template.name}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-chrome-muted)]">
                      {template.description}
                    </p>
                    <span className="mt-2 text-[11px] font-medium text-[var(--color-accent)] opacity-0 transition-opacity group-hover:opacity-100">
                      Use this template →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
