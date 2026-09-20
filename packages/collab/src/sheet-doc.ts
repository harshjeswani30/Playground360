import * as Y from 'yjs';
import {
  ERR,
  evaluateFormula,
  isError,
  parseA1,
  toA1,
  type CellAddress,
  type CellValue,
  type EvaluationContext,
} from './formula.js';

/**
 * The spreadsheet CRDT document.
 *
 * Layout:
 *   sheets     : Y.Array<string>                 sheet order
 *   sheet:<id> : Y.Map<string, Y.Map<any>>       cells keyed by "A1"
 *   meta       : Y.Map<any>                      titles, column widths, row heights
 *
 * Cells are individually-keyed maps so two people editing two cells never
 * conflict — the same reasoning as the canvas document.
 *
 * Only the *input* is stored (`raw`). Computed values are derived on read,
 * because storing them would mean every dependent cell has to be rewritten by
 * whoever happened to type first, turning one edit into a storm of CRDT writes.
 */

export const SHEETS_KEY = 'sheets';
export const SHEET_META_KEY = 'meta';

export interface CellFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  align?: 'left' | 'center' | 'right';
  color?: string;
  background?: string;
  /** Number format pattern, e.g. '0.00', '0%', '₹#,##0.00'. */
  numberFormat?: string;
  wrap?: boolean;
}

export interface SheetMeta {
  id: string;
  name: string;
  rowCount: number;
  colCount: number;
  columnWidths: Record<number, number>;
  rowHeights: Record<number, number>;
  frozenRows: number;
  frozenCols: number;
}

export const DEFAULT_SHEET: Omit<SheetMeta, 'id' | 'name'> = {
  rowCount: 200,
  colCount: 26,
  columnWidths: {},
  rowHeights: {},
  frozenRows: 0,
  frozenCols: 0,
};

export function getSheetOrder(doc: Y.Doc): Y.Array<string> {
  return doc.getArray<string>(SHEETS_KEY);
}

export function getSheetMeta(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap<unknown>(SHEET_META_KEY);
}

export function getSheetCells(doc: Y.Doc, sheetId: string): Y.Map<Y.Map<unknown>> {
  return doc.getMap<Y.Map<unknown>>(`sheet:${sheetId}`);
}

export function listSheets(doc: Y.Doc): SheetMeta[] {
  const meta = getSheetMeta(doc);
  const seen = new Set<string>();
  const sheets: SheetMeta[] = [];

  // The order array is a CRDT: two clients that both pushed a sheet id can
  // legitimately end up with it twice after merging. Skip duplicates so a
  // sheet tab never renders (or React-keys) twice.
  for (const id of getSheetOrder(doc).toArray()) {
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = (meta.get(id) ?? {}) as Partial<SheetMeta>;
    sheets.push({ id, name: entry.name ?? 'Sheet', ...DEFAULT_SHEET, ...entry } as SheetMeta);
  }

  return sheets;
}

export function createSheet(
  doc: Y.Doc,
  sheetId: string,
  name: string,
  origin: unknown = 'local',
): SheetMeta {
  const sheet: SheetMeta = { id: sheetId, name, ...DEFAULT_SHEET };
  doc.transact(() => {
    getSheetMeta(doc).set(sheetId, sheet);
    getSheetOrder(doc).push([sheetId]);
  }, origin);
  return sheet;
}

export function renameSheet(doc: Y.Doc, sheetId: string, name: string, origin: unknown = 'local'): void {
  const meta = getSheetMeta(doc);
  const current = (meta.get(sheetId) ?? {}) as Partial<SheetMeta>;
  doc.transact(() => meta.set(sheetId, { ...current, id: sheetId, name }), origin);
}

export function deleteSheet(doc: Y.Doc, sheetId: string, origin: unknown = 'local'): boolean {
  const order = getSheetOrder(doc);
  const index = order.toArray().indexOf(sheetId);
  if (index === -1) return false;
  // Refuse to delete the final sheet: a spreadsheet with no sheet has no
  // sensible UI state to fall back to.
  if (order.length <= 1) return false;

  doc.transact(() => {
    order.delete(index, 1);
    getSheetMeta(doc).delete(sheetId);
    getSheetCells(doc, sheetId).clear();
  }, origin);
  return true;
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

export interface StoredCell {
  /** Exactly what the user typed. A leading '=' marks a formula. */
  raw: string;
  format?: CellFormat;
  updatedBy?: string;
  updatedAt?: number;
}

export function readCell(doc: Y.Doc, sheetId: string, ref: string): StoredCell | null {
  const entry = getSheetCells(doc, sheetId).get(ref.toUpperCase());
  return entry ? (entry.toJSON() as StoredCell) : null;
}

export function setCell(
  doc: Y.Doc,
  sheetId: string,
  ref: string,
  raw: string,
  userId: string,
  origin: unknown = 'local',
): void {
  const cells = getSheetCells(doc, sheetId);
  const key = ref.toUpperCase();

  doc.transact(() => {
    // Clearing a cell removes the entry so the sheet does not accumulate
    // thousands of empty maps after a large delete.
    if (raw === '') {
      const existing = cells.get(key);
      if (existing && !existing.get('format')) {
        cells.delete(key);
        return;
      }
    }

    let entry = cells.get(key);
    if (!entry) {
      entry = new Y.Map<unknown>();
      cells.set(key, entry);
    }
    entry.set('raw', raw);
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);
}

export function setCellFormat(
  doc: Y.Doc,
  sheetId: string,
  ref: string,
  format: CellFormat,
  userId: string,
  origin: unknown = 'local',
): void {
  const cells = getSheetCells(doc, sheetId);
  const key = ref.toUpperCase();

  doc.transact(() => {
    let entry = cells.get(key);
    if (!entry) {
      entry = new Y.Map<unknown>();
      entry.set('raw', '');
      cells.set(key, entry);
    }
    const current = (entry.get('format') ?? {}) as CellFormat;
    entry.set('format', { ...current, ...format });
    entry.set('updatedBy', userId);
    entry.set('updatedAt', Date.now());
  }, origin);
}

export function clearRange(
  doc: Y.Doc,
  sheetId: string,
  refs: readonly string[],
  origin: unknown = 'local',
): void {
  const cells = getSheetCells(doc, sheetId);
  doc.transact(() => {
    for (const ref of refs) cells.delete(ref.toUpperCase());
  }, origin);
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

/**
 * Parses a raw cell input into a value, without evaluating formulas.
 * `"1,234"`, `"50%"` and `"TRUE"` are recognised the way a user expects.
 */
export function parseLiteral(raw: string): CellValue {
  if (raw === '') return null;

  const trimmed = raw.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'TRUE') return true;
  if (upper === 'FALSE') return false;

  if (trimmed.endsWith('%')) {
    const percent = Number(trimmed.slice(0, -1).replace(/,/g, ''));
    if (!Number.isNaN(percent)) return percent / 100;
  }

  const numeric = Number(trimmed.replace(/,/g, ''));
  if (trimmed !== '' && !Number.isNaN(numeric) && /^[-+]?[\d.,eE+]+$/.test(trimmed)) return numeric;

  return raw;
}

/**
 * Builds an evaluation context over one sheet.
 *
 * Cycle detection is done by tracking the set of cells currently on the
 * evaluation stack. A cell that is re-entered while still being computed
 * resolves to #CYCLE! rather than overflowing the stack.
 */
export function createEvaluator(
  doc: Y.Doc,
  sheetId: string,
): { evaluate(ref: string): CellValue; evaluateAll(): Map<string, CellValue> } {
  const cells = getSheetCells(doc, sheetId);
  const cache = new Map<string, CellValue>();
  const visiting = new Set<string>();

  function valueAt(address: CellAddress): CellValue {
    return evaluateRef(toA1(address));
  }

  function evaluateRef(ref: string): CellValue {
    const key = ref.toUpperCase();

    const cached = cache.get(key);
    if (cached !== undefined) return cached;

    if (visiting.has(key)) return ERR.cycle();

    const entry = cells.get(key);
    if (!entry) return null;

    const raw = entry.get('raw');
    if (typeof raw !== 'string' || raw === '') return null;

    if (!raw.startsWith('=')) {
      const literal = parseLiteral(raw);
      cache.set(key, literal);
      return literal;
    }

    visiting.add(key);
    let result: CellValue;
    try {
      const context: EvaluationContext = { getCellValue: valueAt, visiting };
      result = evaluateFormula(raw, context);
    } finally {
      visiting.delete(key);
    }

    // A cycle detected deeper in the chain must not be cached as a stable
    // value: the cell is only in error because of where evaluation started.
    if (!(isError(result) && result.code === '#CYCLE!')) cache.set(key, result);
    return result;
  }

  return {
    evaluate: evaluateRef,
    evaluateAll() {
      const values = new Map<string, CellValue>();
      cells.forEach((_entry, key) => values.set(key, evaluateRef(key)));
      return values;
    },
  };
}

/** Formats a computed value for display, honouring the cell's number format. */
export function formatValue(value: CellValue, format?: CellFormat): string {
  if (value === null) return '';
  if (isError(value)) return value.code;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';

  if (typeof value === 'number') {
    const pattern = format?.numberFormat;
    if (!pattern) {
      return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(10)));
    }
    if (pattern.includes('%')) {
      const decimals = (pattern.split('.')[1] ?? '').replace(/[^0#]/g, '').length;
      return `${(value * 100).toFixed(decimals)}%`;
    }
    const decimals = (pattern.split('.')[1] ?? '').replace(/[^0#]/g, '').length;
    const fixed = value.toFixed(decimals);
    return pattern.includes(',') ? Number(fixed).toLocaleString(undefined, {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }) : fixed;
  }

  return value;
}

// ---------------------------------------------------------------------------
// Import / export
// ---------------------------------------------------------------------------

/** Row-major CSV export of the computed values. */
export function toCsv(doc: Y.Doc, sheetId: string): string {
  const cells = getSheetCells(doc, sheetId);
  const evaluator = createEvaluator(doc, sheetId);

  let maxRow = 0;
  let maxCol = 0;
  cells.forEach((_entry, key) => {
    const address = parseA1(key);
    if (!address) return;
    maxRow = Math.max(maxRow, address.row);
    maxCol = Math.max(maxCol, address.col);
  });

  const lines: string[] = [];
  for (let row = 0; row <= maxRow; row += 1) {
    const fields: string[] = [];
    for (let col = 0; col <= maxCol; col += 1) {
      const value = evaluator.evaluate(toA1({ row, col }));
      const text = formatValue(value);
      fields.push(/[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
    }
    lines.push(fields.join(','));
  }
  return lines.join('\n');
}

/** Parses CSV (RFC 4180, including quoted fields) into the sheet. */
export function fromCsv(
  doc: Y.Doc,
  sheetId: string,
  csv: string,
  userId: string,
  origin: unknown = 'import',
): { rows: number; cols: number } {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < csv.length; i += 1) {
    const char = csv[i]!;

    if (inQuotes) {
      if (char === '"') {
        if (csv[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  const cells = getSheetCells(doc, sheetId);
  let maxCols = 0;

  doc.transact(() => {
    for (let r = 0; r < rows.length; r += 1) {
      const line = rows[r]!;
      maxCols = Math.max(maxCols, line.length);
      for (let c = 0; c < line.length; c += 1) {
        const raw = line[c]!;
        if (raw === '') continue;
        const key = toA1({ row: r, col: c });
        const entry = new Y.Map<unknown>();
        entry.set('raw', raw);
        entry.set('updatedBy', userId);
        entry.set('updatedAt', Date.now());
        cells.set(key, entry);
      }
    }
  }, origin);

  return { rows: rows.length, cols: maxCols };
}

/** Summary written to the `spreadsheets.summary` column for listings. */
export function summarise(doc: Y.Doc): { sheets: { id: string; name: string; cells: number }[] } {
  return {
    sheets: listSheets(doc).map((sheet) => ({
      id: sheet.id,
      name: sheet.name,
      cells: getSheetCells(doc, sheet.id).size,
    })),
  };
}
