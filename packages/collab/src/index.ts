export * from './formula.js';
export type { CellFormat, StoredCell } from './sheet-doc.js';
export { formatValue } from './sheet-doc.js';
export { SLIDE_WIDTH, SLIDE_HEIGHT, type SlideMeta, type SlideLayout, type SlideElement } from './deck-doc.js';
export { languageForPath, type Template } from './code-doc.js';
export * as canvasDoc from './canvas-doc.js';
export * as sheetDoc from './sheet-doc.js';
export * as codeDoc from './code-doc.js';
export * as deckDoc from './deck-doc.js';

export {
  getObjects,
  getMeta as getCanvasMeta,
  readAllObjects,
  readObjectById,
  createObject,
  updateObject,
  deleteObject,
  restoreObject,
  bringToFront,
  sendToBack,
  bringAbove,
  sendBelow,
  translateObjects,
  scaleObjects,
  assignFrame,
  encodeSnapshot,
  applySnapshot,
  docFromSnapshot,
  projectToRows,
  countObjects,
  topIndex,
  type CanvasObjectRow,
  type CreateObjectInput,
} from './canvas-doc.js';
