import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createEvaluator,
  createSheet,
  deleteSheet,
  formatValue,
  fromCsv,
  listSheets,
  parseLiteral,
  readCell,
  renameSheet,
  setCell,
  setCellFormat,
  summarise,
  toCsv,
} from '../src/sheet-doc.js';
import { isError } from '../src/formula.js';

const USER = 'usr_teacher00000000000000';

function newSheet(): { doc: Y.Doc; sheetId: string } {
  const doc = new Y.Doc();
  createSheet(doc, 'sheet_1', 'Sheet 1');
  return { doc, sheetId: 'sheet_1' };
}

describe('sheet management', () => {
  it('creates, renames and lists sheets in order', () => {
    const { doc } = newSheet();
    createSheet(doc, 'sheet_2', 'Results');

    expect(listSheets(doc).map((s) => s.name)).toEqual(['Sheet 1', 'Results']);

    renameSheet(doc, 'sheet_1', 'Data');
    expect(listSheets(doc).map((s) => s.name)).toEqual(['Data', 'Results']);
  });

  it('refuses to delete the last remaining sheet', () => {
    const { doc } = newSheet();
    expect(deleteSheet(doc, 'sheet_1')).toBe(false);

    createSheet(doc, 'sheet_2', 'Second');
    expect(deleteSheet(doc, 'sheet_1')).toBe(true);
    expect(listSheets(doc)).toHaveLength(1);
  });

  it('summarises sheets with their cell counts', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '1', USER);
    setCell(doc, sheetId, 'A2', '2', USER);

    expect(summarise(doc).sheets[0]).toMatchObject({ name: 'Sheet 1', cells: 2 });
  });
});

describe('cell storage', () => {
  it('stores exactly what the user typed', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=SUM(B1:B3)', USER);

    expect(readCell(doc, sheetId, 'A1')?.raw).toBe('=SUM(B1:B3)');
    expect(readCell(doc, sheetId, 'A1')?.updatedBy).toBe(USER);
  });

  it('normalises references to uppercase', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'a1', '7', USER);
    expect(readCell(doc, sheetId, 'A1')?.raw).toBe('7');
  });

  it('removes an unformatted cell when cleared, keeping formatted ones', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '1', USER);
    setCell(doc, sheetId, 'A1', '', USER);
    expect(readCell(doc, sheetId, 'A1')).toBeNull();

    setCell(doc, sheetId, 'B1', '2', USER);
    setCellFormat(doc, sheetId, 'B1', { bold: true }, USER);
    setCell(doc, sheetId, 'B1', '', USER);
    expect(readCell(doc, sheetId, 'B1')?.format?.bold).toBe(true);
  });

  it('merges format patches', () => {
    const { doc, sheetId } = newSheet();
    setCellFormat(doc, sheetId, 'A1', { bold: true }, USER);
    setCellFormat(doc, sheetId, 'A1', { align: 'right' }, USER);

    expect(readCell(doc, sheetId, 'A1')?.format).toMatchObject({ bold: true, align: 'right' });
  });
});

describe('literal parsing', () => {
  it('recognises numbers, percentages and booleans', () => {
    expect(parseLiteral('42')).toBe(42);
    expect(parseLiteral('3.14')).toBe(3.14);
    expect(parseLiteral('1,234')).toBe(1234);
    expect(parseLiteral('50%')).toBe(0.5);
    expect(parseLiteral('TRUE')).toBe(true);
    expect(parseLiteral('false')).toBe(false);
    expect(parseLiteral('')).toBeNull();
  });

  it('leaves anything else as text', () => {
    expect(parseLiteral('Newton')).toBe('Newton');
    expect(parseLiteral('12abc')).toBe('12abc');
    expect(parseLiteral('2024-01-01')).toBe('2024-01-01');
  });
});

describe('evaluation', () => {
  it('evaluates a formula chain', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '10', USER);
    setCell(doc, sheetId, 'A2', '20', USER);
    setCell(doc, sheetId, 'A3', '=A1+A2', USER);
    setCell(doc, sheetId, 'A4', '=A3*2', USER);

    const evaluator = createEvaluator(doc, sheetId);
    expect(evaluator.evaluate('A3')).toBe(30);
    expect(evaluator.evaluate('A4')).toBe(60);
  });

  it('detects a direct self-reference as a cycle', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=A1+1', USER);

    const result = createEvaluator(doc, sheetId).evaluate('A1');
    expect(isError(result)).toBe(true);
    expect(String(result)).toBe('#CYCLE!');
  });

  it('detects an indirect cycle without overflowing the stack', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=B1', USER);
    setCell(doc, sheetId, 'B1', '=C1', USER);
    setCell(doc, sheetId, 'C1', '=A1', USER);

    const evaluator = createEvaluator(doc, sheetId);
    expect(() => evaluator.evaluate('A1')).not.toThrow();
    expect(String(evaluator.evaluate('A1'))).toBe('#CYCLE!');
  });

  it('keeps evaluating unrelated cells after a cycle', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=A1', USER);
    setCell(doc, sheetId, 'B1', '=1+1', USER);

    const evaluator = createEvaluator(doc, sheetId);
    expect(String(evaluator.evaluate('A1'))).toBe('#CYCLE!');
    expect(evaluator.evaluate('B1')).toBe(2);
  });

  it('evaluates a whole sheet at once', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '5', USER);
    setCell(doc, sheetId, 'A2', '=A1*3', USER);

    const values = createEvaluator(doc, sheetId).evaluateAll();
    expect(values.get('A1')).toBe(5);
    expect(values.get('A2')).toBe(15);
  });

  it('treats a missing cell as blank', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=Z99+1', USER);
    expect(createEvaluator(doc, sheetId).evaluate('A1')).toBe(1);
  });
});

describe('formatting', () => {
  it('formats numbers with a pattern', () => {
    expect(formatValue(1234.5678, { numberFormat: '0.00' })).toBe('1234.57');
    expect(formatValue(0.25, { numberFormat: '0%' })).toBe('25%');
    expect(formatValue(0.2567, { numberFormat: '0.0%' })).toBe('25.7%');
  });

  it('renders errors and booleans readably', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', '=1/0', USER);
    const value = createEvaluator(doc, sheetId).evaluate('A1');

    expect(formatValue(value)).toBe('#DIV/0!');
    expect(formatValue(true)).toBe('TRUE');
    expect(formatValue(null)).toBe('');
  });
});

describe('CSV round-trip', () => {
  it('imports CSV including quoted fields with commas and newlines', () => {
    const { doc, sheetId } = newSheet();
    const csv = 'Name,Score\n"Sharma, Rahul",88\n"multi\nline",5';
    const result = fromCsv(doc, sheetId, csv, USER);

    expect(result.rows).toBe(3);
    expect(result.cols).toBe(2);
    expect(readCell(doc, sheetId, 'A2')?.raw).toBe('Sharma, Rahul');
    expect(readCell(doc, sheetId, 'A3')?.raw).toBe('multi\nline');
    expect(readCell(doc, sheetId, 'B2')?.raw).toBe('88');
  });

  it('handles escaped double quotes on import', () => {
    const { doc, sheetId } = newSheet();
    fromCsv(doc, sheetId, 'a,"say ""hi"""', USER);
    expect(readCell(doc, sheetId, 'B1')?.raw).toBe('say "hi"');
  });

  it('exports computed values, re-quoting where needed', () => {
    const { doc, sheetId } = newSheet();
    setCell(doc, sheetId, 'A1', 'Name', USER);
    setCell(doc, sheetId, 'B1', 'Total', USER);
    setCell(doc, sheetId, 'A2', 'Sharma, Rahul', USER);
    setCell(doc, sheetId, 'B2', '=40+48', USER);

    const csv = toCsv(doc, sheetId);
    expect(csv).toBe('Name,Total\n"Sharma, Rahul",88');
  });

  it('survives a full import → export → import cycle', () => {
    const { doc, sheetId } = newSheet();
    const original = 'a,b\n1,2\n3,4';
    fromCsv(doc, sheetId, original, USER);

    const exported = toCsv(doc, sheetId);
    const doc2 = new Y.Doc();
    createSheet(doc2, 'sheet_1', 'Sheet 1');
    fromCsv(doc2, 'sheet_1', exported, USER);

    expect(toCsv(doc2, 'sheet_1')).toBe(exported);
  });
});

describe('concurrent cell editing', () => {
  it('merges two users editing different cells', () => {
    const { doc: a, sheetId } = newSheet();
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    setCell(a, sheetId, 'A1', '100', 'usr_a0000000000000000000');
    setCell(b, sheetId, 'B1', '200', 'usr_b0000000000000000000');

    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));

    const evaluator = createEvaluator(a, sheetId);
    expect(evaluator.evaluate('A1')).toBe(100);
    expect(evaluator.evaluate('B1')).toBe(200);
    expect(readCell(b, sheetId, 'A1')?.raw).toBe('100');
  });

  it('converges when two users edit the same cell', () => {
    const { doc: a, sheetId } = newSheet();
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    setCell(a, sheetId, 'A1', 'from-a', 'usr_a0000000000000000000');
    setCell(b, sheetId, 'A1', 'from-b', 'usr_b0000000000000000000');

    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));

    expect(readCell(a, sheetId, 'A1')?.raw).toBe(readCell(b, sheetId, 'A1')?.raw);
  });
});
