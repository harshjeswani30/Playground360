import * as Y from 'yjs';
import {
  DEFAULT_STYLE,
  between,
  last as lastIndex,
  type ObjectStyle,
} from '@playground/shared';

/**
 * The presentation CRDT document.
 *
 * Layout:
 *   slides        : Y.Map<string, Y.Map<any>>   slide metadata keyed by id
 *   elements:<id> : Y.Map<string, Y.Map<any>>   one element map per slide
 *   notes:<id>    : Y.Text                      speaker notes (character-merged)
 *   meta          : Y.Map<any>                  theme, dimensions
 *
 * Slide elements reuse the canvas style model so a shape drawn on the canvas
 * and a shape on a slide render through the same code path.
 */

export const SLIDES_KEY = 'slides';
export const DECK_META_KEY = 'meta';

/** 16:9 at a comfortable authoring resolution. */
export const SLIDE_WIDTH = 1280;
export const SLIDE_HEIGHT = 720;

export const SLIDE_LAYOUTS = [
  'title',
  'title-content',
  'two-column',
  'content-only',
  'section',
  'blank',
] as const;
export type SlideLayout = (typeof SLIDE_LAYOUTS)[number];

export interface SlideMeta {
  id: string;
  order: string;
  title: string;
  layout: SlideLayout;
  background: string;
  createdBy: string;
  createdAt: number;
  updatedBy: string;
  updatedAt: number;
  deleted?: boolean;
}

export const SLIDE_ELEMENT_TYPES = ['text', 'image', 'shape', 'line', 'table', 'code'] as const;
export type SlideElementType = (typeof SLIDE_ELEMENT_TYPES)[number];

export interface SlideElement {
  id: string;
  type: SlideElementType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  z: string;
  style: ObjectStyle;
  text?: string;
  fileId?: string;
  shape?: 'rectangle' | 'ellipse' | 'arrow' | 'star';
  /** Marks a placeholder created by the layout, so it can be auto-filled. */
  placeholder?: 'title' | 'body' | 'subtitle' | null;
  createdBy: string;
  updatedBy: string;
  updatedAt: number;
}

export function getSlides(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(SLIDES_KEY);
}

export function getSlideElements(doc: Y.Doc, slideId: string): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(`elements:${slideId}`);
}

export function getSpeakerNotes(doc: Y.Doc, slideId: string): Y.Text {
  return doc.getText(`notes:${slideId}`);
}

export function getDeckMeta(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(DECK_META_KEY);
}

export function listSlides(doc: Y.Doc, options: { includeDeleted?: boolean } = {}): SlideMeta[] {
  const slides: SlideMeta[] = [];
  getSlides(doc).forEach((entry) => {
    const meta = entry.toJSON() as SlideMeta;
    if (!meta.id) return;
    if (!options.includeDeleted && meta.deleted) return;
    slides.push(meta);
  });
  return slides.sort((a, b) => (a.order < b.order ? -1 : a.order > b.order ? 1 : 0));
}

export function listElements(doc: Y.Doc, slideId: string): SlideElement[] {
  const elements: SlideElement[] = [];
  getSlideElements(doc, slideId).forEach((entry) => {
    const element = entry.toJSON() as SlideElement;
    if (element.id) elements.push(element);
  });
  return elements.sort((a, b) => (a.z < b.z ? -1 : a.z > b.z ? 1 : 0));
}

/** Placeholder boxes for each layout, in slide coordinates. */
const LAYOUT_PLACEHOLDERS: Record<
  SlideLayout,
  { placeholder: 'title' | 'body' | 'subtitle'; x: number; y: number; width: number; height: number; fontSize: number }[]
> = {
  title: [
    { placeholder: 'title', x: 120, y: 250, width: 1040, height: 140, fontSize: 64 },
    { placeholder: 'subtitle', x: 120, y: 410, width: 1040, height: 80, fontSize: 28 },
  ],
  'title-content': [
    { placeholder: 'title', x: 80, y: 60, width: 1120, height: 100, fontSize: 44 },
    { placeholder: 'body', x: 80, y: 190, width: 1120, height: 460, fontSize: 24 },
  ],
  'two-column': [
    { placeholder: 'title', x: 80, y: 60, width: 1120, height: 100, fontSize: 44 },
    { placeholder: 'body', x: 80, y: 190, width: 540, height: 460, fontSize: 22 },
    { placeholder: 'body', x: 660, y: 190, width: 540, height: 460, fontSize: 22 },
  ],
  'content-only': [{ placeholder: 'body', x: 80, y: 80, width: 1120, height: 560, fontSize: 24 }],
  section: [{ placeholder: 'title', x: 120, y: 300, width: 1040, height: 120, fontSize: 52 }],
  blank: [],
};

export function createSlide(
  doc: Y.Doc,
  input: {
    id: string;
    layout?: SlideLayout;
    title?: string;
    afterSlideId?: string | null;
    userId: string;
    makeElementId: () => string;
  },
  origin: unknown = 'local',
): SlideMeta {
  const layout = input.layout ?? 'title-content';
  const now = Date.now();
  const slides = listSlides(doc, { includeDeleted: true });

  let order: string;
  if (input.afterSlideId === undefined || input.afterSlideId === null) {
    order = lastIndex(slides.map((slide) => slide.order));
  } else {
    const index = slides.findIndex((slide) => slide.id === input.afterSlideId);
    const lower = index >= 0 ? slides[index]!.order : null;
    const upper = index >= 0 ? (slides[index + 1]?.order ?? null) : null;
    order = between(lower, upper);
  }

  const meta: SlideMeta = {
    id: input.id,
    order,
    title: input.title ?? '',
    layout,
    background: '#ffffff',
    createdBy: input.userId,
    createdAt: now,
    updatedBy: input.userId,
    updatedAt: now,
    deleted: false,
  };

  doc.transact(() => {
    const entry = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(meta)) entry.set(key, value);
    getSlides(doc).set(input.id, entry);

    // Seed the layout's placeholders so the slide is immediately editable
    // rather than an empty rectangle the user has to populate by hand.
    const elements = getSlideElements(doc, input.id);
    let z: string | null = null;
    for (const spec of LAYOUT_PLACEHOLDERS[layout]) {
      z = between(z, null);
      const elementId = input.makeElementId();
      const element = new Y.Map<unknown>();
      const style: ObjectStyle = {
        ...DEFAULT_STYLE,
        fontSize: spec.fontSize,
        fontWeight: spec.placeholder === 'title' ? 600 : 400,
        stroke: spec.placeholder === 'subtitle' ? '#6b6259' : '#2b2724',
      };
      const value: SlideElement = {
        id: elementId,
        type: 'text',
        x: spec.x,
        y: spec.y,
        width: spec.width,
        height: spec.height,
        rotation: 0,
        z,
        style,
        text: spec.placeholder === 'title' ? (input.title ?? '') : '',
        placeholder: spec.placeholder,
        createdBy: input.userId,
        updatedBy: input.userId,
        updatedAt: now,
      };
      for (const [key, entryValue] of Object.entries(value)) element.set(key, entryValue);
      elements.set(elementId, element);
    }
  }, origin);

  return meta;
}

export function updateSlide(
  doc: Y.Doc,
  slideId: string,
  patch: Partial<SlideMeta>,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const entry = getSlides(doc).get(slideId);
  if (!entry) return false;

  doc.transact(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'id' || key === 'createdBy' || key === 'createdAt') continue;
      entry.set(key, value);
    }
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function deleteSlide(doc: Y.Doc, slideId: string, userId: string, origin: unknown = 'local'): boolean {
  const entry = getSlides(doc).get(slideId);
  if (!entry) return false;

  doc.transact(() => {
    entry.set('deleted', true);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function reorderSlide(
  doc: Y.Doc,
  slideId: string,
  afterSlideId: string | null,
  origin: unknown = 'local',
): boolean {
  const entry = getSlides(doc).get(slideId);
  if (!entry) return false;

  const slides = listSlides(doc).filter((slide) => slide.id !== slideId);

  let lower: string | null = null;
  let upper: string | null = null;

  if (afterSlideId === null) {
    upper = slides[0]?.order ?? null;
  } else {
    const index = slides.findIndex((slide) => slide.id === afterSlideId);
    if (index === -1) return false;
    lower = slides[index]!.order;
    upper = slides[index + 1]?.order ?? null;
  }

  doc.transact(() => entry.set('order', between(lower, upper)), origin);
  return true;
}

/** Element patch with a partial style, merged onto the existing style. */
export type SlideElementPatch = Partial<Omit<SlideElement, 'style'>> & {
  style?: Partial<ObjectStyle>;
};

export function addElement(
  doc: Y.Doc,
  slideId: string,
  element: Omit<SlideElement, 'z' | 'updatedAt' | 'updatedBy' | 'style'> & {
    z?: string;
    style?: Partial<ObjectStyle>;
  },
  userId: string,
  origin: unknown = 'local',
): SlideElement {
  const elements = getSlideElements(doc, slideId);
  const existing = listElements(doc, slideId).map((item) => item.z);
  const z = element.z ?? lastIndex(existing);

  const value: SlideElement = {
    ...element,
    z,
    style: { ...DEFAULT_STYLE, ...element.style },
    updatedBy: userId,
    updatedAt: Date.now(),
  };

  doc.transact(() => {
    const entry = new Y.Map<unknown>();
    for (const [key, entryValue] of Object.entries(value)) entry.set(key, entryValue);
    elements.set(value.id, entry);
  }, origin);

  return value;
}

export function updateElement(
  doc: Y.Doc,
  slideId: string,
  elementId: string,
  patch: SlideElementPatch,
  userId: string,
  origin: unknown = 'local',
): boolean {
  const entry = getSlideElements(doc, slideId).get(elementId);
  if (!entry) return false;

  doc.transact(() => {
    for (const [key, value] of Object.entries(patch)) {
      if (key === 'id' || key === 'createdBy') continue;
      if (key === 'style' && value && typeof value === 'object') {
        const current = (entry.get('style') ?? {}) as ObjectStyle;
        entry.set('style', { ...current, ...(value as Partial<ObjectStyle>) });
        continue;
      }
      entry.set(key, value);
    }
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);

  return true;
}

export function removeElement(
  doc: Y.Doc,
  slideId: string,
  elementId: string,
  origin: unknown = 'local',
): boolean {
  const elements = getSlideElements(doc, slideId);
  if (!elements.has(elementId)) return false;
  doc.transact(() => elements.delete(elementId), origin);
  return true;
}

export function readSpeakerNotes(doc: Y.Doc, slideId: string): string {
  return getSpeakerNotes(doc, slideId).toString();
}

/** Row projection written to `presentation_slides` for ordering and search. */
export function projectSlideRows(
  doc: Y.Doc,
): { id: string; order: string; title: string; speakerNotes: string }[] {
  return listSlides(doc).map((slide) => ({
    id: slide.id,
    order: slide.order,
    title: slide.title || deriveTitle(doc, slide.id),
    speakerNotes: readSpeakerNotes(doc, slide.id),
  }));
}

/** Falls back to the first text element when the slide has no explicit title. */
function deriveTitle(doc: Y.Doc, slideId: string): string {
  const titleElement = listElements(doc, slideId).find(
    (element) => element.placeholder === 'title' && element.text,
  );
  if (titleElement?.text) return titleElement.text.slice(0, 200);

  const firstText = listElements(doc, slideId).find((element) => element.type === 'text' && element.text);
  return firstText?.text?.slice(0, 200) ?? '';
}
