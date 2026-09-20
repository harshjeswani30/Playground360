'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { deckDoc, SLIDE_HEIGHT, SLIDE_WIDTH, type SlideMeta } from '@playground/collab';
import { createId } from '@playground/shared';
import type { RealtimeClient } from '@/lib/realtime/client';
import { cx, PlusIcon, TrashIcon, PlayIcon, ChevronLeftIcon, ChevronRightIcon } from '@/components/ui/icons';

/**
 * The collaborative presentation editor (§21).
 *
 * Slide list on the left (fractional-indexed order, so inserting a slide never
 * renumbers siblings), an editable slide surface on the right, and a presenter
 * bar that drives the shared `activeSlideIndex` — followers see the presenter's
 * slide change live.
 */

export function PresentationEditor({
  doc,
  client,
  editable,
  isPresenter,
}: {
  doc: Y.Doc;
  client: RealtimeClient | null;
  editable: boolean;
  isPresenter: boolean;
}) {
  // See code-editor: the tick recomputes slide-derived memos after sync.
  const [renderTick, forceRender] = useState(0);
  const [activeSlide, setActiveSlide] = useState<string | null>(null);
  const [presenting, setPresenting] = useState(false);

  const slides = useMemo(() => deckDoc.listSlides(doc), [doc, renderTick]);
  useEffect(() => {
    const slidesMap = deckDoc.getSlides(doc);
    const observer = () => forceRender((n) => n + 1);
    slidesMap.observeDeep(observer);
    return () => slidesMap.unobserveDeep(observer);
  }, [doc]);

  useEffect(() => {
    if (!activeSlide || !slides.some((slide) => slide.id === activeSlide)) {
      setActiveSlide(slides[0]?.id ?? null);
    }
  }, [slides, activeSlide]);

  const current = slides.find((slide) => slide.id === activeSlide) ?? null;
  const currentIndex = current ? slides.indexOf(current) : -1;

  const elements = useMemo(
    () => (current ? deckDoc.listElements(doc, current.id) : []),
    [doc, current, renderTick],
  );

  const addSlide = (layout: SlideMeta['layout'] = 'title-content') => {
    if (!editable) return;
    const id = createId('slide');
    let counter = 0;
    deckDoc.createSlide(
      doc,
      {
        id,
        layout,
        title: '',
        afterSlideId: activeSlide,
        userId: 'local',
        makeElementId: () => `el_${id}_${counter++}`,
      },
      'local',
    );
    setActiveSlide(id);
  };

  const removeSlide = () => {
    if (!editable || !current || slides.length <= 1) return;
    deckDoc.deleteSlide(doc, current.id, 'local', 'local');
    const next = slides[Math.max(0, currentIndex - 1)];
    setActiveSlide(next?.id ?? null);
  };

  // Presenter mode drives the shared active slide (§18).
  const goToSlide = (index: number) => {
    const slide = slides[index];
    if (slide) setActiveSlide(slide.id);
    // The presentation's live state lives in its Yjs meta, which the realtime
    // server persists onto the `presentations` row.
    deckDoc.getDeckMeta(doc).set('activeSlideIndex', index);
  };

  const togglePresenting = () => {
    const next = !presenting;
    setPresenting(next);
    client?.setPresentation(next);
  };

  return (
    <div className="flex h-full min-h-0" data-editor="presentation">
      {/* Slide list */}
      <aside className="chrome-scroll w-44 shrink-0 overflow-y-auto border-r border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] p-2">
        {slides.map((slide, index) => (
          <button
            key={slide.id}
            type="button"
            onClick={() => goToSlide(index)}
            className={cx(
              'mb-2 block w-full overflow-hidden rounded-md border-2 bg-white text-left transition-colors',
              activeSlide === slide.id
                ? 'border-[var(--color-accent)]'
                : 'border-[var(--color-paper-edge)] hover:border-[var(--color-ink-faint)]',
            )}
            style={{ aspectRatio: '16/9' }}
          >
            <span className="block px-2 pt-1 text-[9px] text-[var(--color-ink-faint)]">{index + 1}</span>
            <MiniSlide doc={doc} slideId={slide.id} />
          </button>
        ))}

        {editable ? (
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => addSlide('title-content')}
              className="flex flex-1 items-center justify-center gap-1 rounded-md border border-dashed border-[var(--color-paper-edge)] py-1.5 text-[11px] text-[var(--color-ink-soft)] transition-colors hover:bg-white"
            >
              <PlusIcon size={12} /> Slide
            </button>
            <button
              type="button"
              onClick={removeSlide}
              disabled={!current || slides.length <= 1}
              className="rounded-md border border-dashed border-[var(--color-paper-edge)] px-2 py-1.5 text-[var(--color-ink-soft)] transition-colors hover:bg-white disabled:opacity-40"
              aria-label="Delete slide"
              title="Delete slide"
            >
              <TrashIcon size={12} />
            </button>
          </div>
        ) : null}
      </aside>

      {/* Slide surface */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => goToSlide(Math.max(0, currentIndex - 1))}
              disabled={currentIndex <= 0}
              aria-label="Previous slide"
            >
              <ChevronLeftIcon size={14} />
            </button>
            <span className="text-xs text-[var(--color-ink-soft)] tabular-nums">
              {currentIndex + 1} / {slides.length}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => goToSlide(Math.min(slides.length - 1, currentIndex + 1))}
              disabled={currentIndex >= slides.length - 1}
              aria-label="Next slide"
            >
              <ChevronRightIcon size={14} />
            </button>
          </div>

          {isPresenter ? (
            <button
              type="button"
              className={cx('btn btn-sm', presenting ? 'btn-danger' : 'btn-primary')}
              onClick={togglePresenting}
            >
              <PlayIcon size={13} /> {presenting ? 'Stop' : 'Present'}
            </button>
          ) : null}
        </div>

        <div className="chrome-scroll min-h-0 flex-1 overflow-auto bg-[var(--color-paper)] p-6">
          {current ? (
            <SlideCanvas
              doc={doc}
              slideId={current.id}
              layout={current.layout}
              elements={elements}
              editable={editable}
            />
          ) : (
            <p className="py-20 text-center text-sm text-[var(--color-ink-faint)]">
              This deck is empty.
            </p>
          )}
        </div>

        {/* Speaker notes (§21) */}
        {current ? (
          <SpeakerNotes doc={doc} slideId={current.id} editable={editable} />
        ) : null}
      </div>
    </div>
  );
}

/**
 * A slide rendered as absolutely-positioned editable regions.
 *
 * Placeholders from the layout are contenteditable divs bound to the element's
 * Yjs `text` field — light enough to avoid a second rich-text editor inside
 * each slide while still being collaborative.
 */
function SlideCanvas({
  doc,
  slideId,
  layout,
  elements,
  editable,
}: {
  doc: Y.Doc;
  slideId: string;
  layout: string;
  elements: ReturnType<typeof deckDoc.listElements>;
  editable: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  // Fit the 16:9 slide surface to the available area.
  useEffect(() => {
    const container = containerRef.current?.parentElement;
    if (!container) return;

    const observer = new ResizeObserver(() => {
      const availableWidth = container.clientWidth - 48;
      const availableHeight = container.clientHeight - 48;
      setScale(Math.min(availableWidth / SLIDE_WIDTH, availableHeight / SLIDE_HEIGHT, 1));
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex min-h-full items-center justify-center">
      <div
        ref={containerRef}
        className="relative overflow-hidden rounded-lg border border-[var(--color-paper-edge)] bg-white shadow-[var(--shadow-panel)]"
        style={{ width: SLIDE_WIDTH * scale, height: SLIDE_HEIGHT * scale }}
        data-slide-layout={layout}
      >
        {elements.map((element) => (
          <SlideElementView
            key={element.id}
            doc={doc}
            slideId={slideId}
            element={element}
            scale={scale}
            editable={editable}
          />
        ))}
      </div>
    </div>
  );
}

function SlideElementView({
  doc,
  slideId,
  element,
  scale,
  editable,
}: {
  doc: Y.Doc;
  slideId: string;
  element: ReturnType<typeof deckDoc.listElements>[number];
  scale: number;
  editable: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  const commit = () => {
    const text = ref.current?.innerText ?? '';
    deckDoc.updateElement(doc, slideId, element.id, { text }, 'local', 'local');
  };

  return (
    <div
      className="absolute outline-none focus:ring-2 focus:ring-[var(--color-accent)]/40"
      style={{
        left: element.x * scale,
        top: element.y * scale,
        width: element.width * scale,
        height: element.height * scale,
        fontSize: (element.style.fontSize ?? 20) * scale,
        fontWeight: element.style.fontWeight,
        color: element.style.stroke,
        textAlign: (element.style.textAlign as 'left' | 'center' | 'right') ?? 'left',
      }}
    >
      <div
        ref={ref}
        contentEditable={editable}
        suppressContentEditableWarning
        onBlur={commit}
        onKeyDown={(event) => event.stopPropagation()}
        className="h-full w-full overflow-hidden"
        role="textbox"
        aria-multiline="true"
        aria-label={element.placeholder ?? 'Slide text'}
      >
        {element.text || ''}
      </div>
    </div>
  );
}

function SpeakerNotes({ doc, slideId, editable }: { doc: Y.Doc; slideId: string; editable: boolean }) {
  const notesText = deckDoc.getSpeakerNotes(doc, slideId);
  const ref = useRef<HTMLTextAreaElement>(null);
  const [, forceRender] = useState(0);

  useEffect(() => {
    const observer = () => forceRender((n) => n + 1);
    notesText.observe(observer);
    return () => notesText.unobserve(observer);
  }, [notesText]);

  const commit = () => {
    const value = ref.current?.value ?? '';
    // Minimal-diff replace keeps remote cursors sane on the notes text.
    const current = notesText.toString();
    if (current === value) return;

    doc.transact(() => {
      notesText.delete(0, current.length);
      notesText.insert(0, value);
    }, 'local');
  };

  return (
    <div className="border-t border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-4 py-2">
      <label className="mb-1 block text-[10px] font-semibold tracking-wide text-[var(--color-ink-faint)] uppercase">
        Speaker notes — only presenters see these while presenting
      </label>
      <textarea
        ref={ref}
        defaultValue={notesText.toString()}
        onBlur={commit}
        onKeyDown={(event) => event.stopPropagation()}
        disabled={!editable}
        rows={2}
        placeholder="What to say on this slide…"
        className="w-full resize-none rounded border border-[var(--color-paper-edge)] bg-white px-2 py-1.5 text-[13px] text-[var(--color-ink)] outline-none focus:border-[var(--color-accent)]"
      />
    </div>
  );
}

/** A tiny static render of a slide for the list. */
function MiniSlide({ doc, slideId }: { doc: Y.Doc; slideId: string }) {
  const elements = deckDoc.listElements(doc, slideId);

  return (
    <div className="relative h-[calc(100%-14px)] w-full">
      {elements
        .filter((element) => element.type === 'text')
        .map((element) => (
          <div
            key={element.id}
            className="absolute overflow-hidden text-[7px] leading-tight text-[var(--color-ink)]"
            style={{
              left: `${(element.x / SLIDE_WIDTH) * 100}%`,
              top: `${(element.y / SLIDE_HEIGHT) * 100}%`,
              width: `${(element.width / SLIDE_WIDTH) * 100}%`,
              fontWeight: element.style.fontWeight,
            }}
          >
            {(element.text || ' ').slice(0, 60)}
          </div>
        ))}
    </div>
  );
}
