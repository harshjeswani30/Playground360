'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Y from 'yjs';
import { sheetDoc } from '@playground/collab';
import { columnToLetters, formatValue, isError, FUNCTION_NAMES, type CellValue, type CellFormat } from '@playground/collab';
import type { RealtimeClient } from '@/lib/realtime/client';
import { cx } from '@/components/ui/icons';
import {
  BoldIcon,
  ItalicIcon,
  PlusIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  AlignLeftIcon,
  AlignCenterIcon,
  AlignRightIcon,
} from '@/components/ui/icons';

/**
 * The collaborative spreadsheet editor (§20).
 *
 * The grid is a plain DOM table, not a canvas: a spreadsheet's value is text
 * selection, keyboard navigation and accessibility — things the DOM gives for
 * free. The Yjs document holds one cell map per sheet; the formula engine in
 * `@playground/collab` evaluates against a live snapshot, so every edit
 * recalculates dependents across all connected clients.
 */

const COLUMN_COUNT = 26;
const ROW_COUNT = 60;
const COL_WIDTH = 108;
const ROW_HEIGHT = 28;

export function SpreadsheetEditor({
  doc,
  editable,
}: {
  doc: Y.Doc;
  editable: boolean;
}) {
  const [activeSheet, setActiveSheet] = useState<string>('');
  const [selectedCell, setSelectedCell] = useState<{ row: number; col: number }>({ row: 0, col: 0 });
  const [editingCell, setEditingCell] = useState<{ row: number; col: number } | null>(null);
  const [draft, setDraft] = useState('');
  // See code-editor: the tick recomputes sheet-derived memos after sync.
  const [renderTick, forceRender] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sheets list (created live by anyone).
  // Never create the default sheet during render: the server seeds one and
  // the room syncs it, and a locally-created 'sheet_main' would merge into the
  // order array as a second entry with the same id (duplicate tab/key). An
  // empty list simply means the sync has not arrived yet.
  const sheets = useMemo(() => sheetDoc.listSheets(doc), [doc, renderTick]);

  useEffect(() => {
    if (!activeSheet || !sheets.some((sheet) => sheet.id === activeSheet)) {
      // Empty until the room sync arrives — null, never an asserted index.
      setActiveSheet(sheets[0]?.id ?? null);
    }
  }, [sheets, activeSheet]);

  // Re-render on any remote or local change. Observing the roster (order +
  // meta) rather than the active sheet's cells: before the first sheet syncs,
  // activeSheet is null and a cells observer would watch a map nothing ever
  // writes to — the sheet list would never appear.
  useEffect(() => {
    const observer = () => forceRender((n) => n + 1);
    const order = sheetDoc.getSheetOrder(doc);
    const meta = sheetDoc.getSheetMeta(doc);
    order.observe(observer);
    meta.observeDeep(observer);

    const cells = sheetDoc.getSheetCells(doc, activeSheet ?? '');
    cells.observeDeep(observer);

    return () => {
      order.unobserve(observer);
      meta.unobserveDeep(observer);
      cells.unobserveDeep(observer);
    };
  }, [doc, activeSheet]);

  // No sheet yet == the room sync has not arrived. Render a loader instead of
  // a grid keyed to a sheet that does not exist locally.
  const activeExists = activeSheet !== null && sheets.some((sheet) => sheet.id === activeSheet);

  const evaluator = useMemo(
    () => sheetDoc.createEvaluator(doc, activeSheet ?? ''),
    [doc, activeSheet],
  );

  const selectionRef = `${columnToLetters(selectedCell.col)}${selectedCell.row + 1}`;

  const cellData = useCallback(
    (row: number, col: number) => sheetDoc.readCell(doc, activeSheet, `${columnToLetters(col)}${row + 1}`),
    [doc, activeSheet],
  );

  const setCell = useCallback(
    (row: number, col: number, raw: string, format?: CellFormat) => {
      if (!editable) return;
      const ref = `${columnToLetters(col)}${row + 1}`;
      if (format) sheetDoc.setCellFormat(doc, activeSheet, ref, format, 'local', 'local');
      else sheetDoc.setCell(doc, activeSheet, ref, raw, 'local', 'local');
    },
    [doc, activeSheet, editable],
  );

  if (!activeExists) {
    return (
      <div className="flex h-full items-center justify-center" data-editor="spreadsheet">
        <p className="text-sm text-[var(--color-ink-faint)]">Opening spreadsheet…</p>
      </div>
    );
  }

  const commitDraft = () => {
    if (!editingCell) return;
    setCell(editingCell.row, editingCell.col, draft);
    setEditingCell(null);
  };

  const startEditing = (row: number, col: number, initial?: string) => {
    if (!editable) return;
    const existing = cellData(row, col);
    setEditingCell({ row, col });
    setDraft(initial ?? existing?.raw ?? '');
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (editingCell) return;

    const { row, col } = selectedCell;

    const move = (next: { row: number; col: number }) => {
      event.preventDefault();
      setSelectedCell({
        row: Math.min(ROW_COUNT - 1, Math.max(0, next.row)),
        col: Math.min(COLUMN_COUNT - 1, Math.max(0, next.col)),
      });
    };

    switch (event.key) {
      case 'ArrowUp': return move({ row: row - 1, col });
      case 'ArrowDown': case 'Enter': return move({ row: row + 1, col });
      case 'ArrowLeft': return move({ row, col: col - 1 });
      case 'ArrowRight': case 'Tab': return move({ row, col: col + 1 });
      case 'Home': return move({ row, col: 0 });
      case 'Delete': case 'Backspace':
        event.preventDefault();
        setCell(row, col, '');
        return;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) {
          startEditing(row, col, event.key);
        }
    }
  };

  const selectedData = cellData(selectedCell.row, selectedCell.col);
  const selectedValue = evaluator.evaluate(selectionRef);

  return (
    <div className="flex h-full min-h-0 flex-col" data-editor="spreadsheet">
      {/* Formula bar */}
      <div className="flex items-center gap-2 border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-1.5">
        <span className="w-14 rounded border border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] px-2 py-1 text-center text-xs font-semibold text-[var(--color-ink-soft)] tabular-nums">
          {selectionRef}
        </span>
        <span className="text-xs text-[var(--color-ink-faint)]">fx</span>
        <input
          type="text"
          value={editingCell ? draft : (selectedData?.raw ?? '')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              commitDraft();
            } else if (event.key === 'Escape') {
              setEditingCell(null);
            }
            event.stopPropagation();
          }}
          onFocus={() => {
            if (!editingCell) startEditing(selectedCell.row, selectedCell.col);
          }}
          disabled={!editable}
          placeholder="Enter a value or =FORMULA()"
          className="field flex-1 py-1 text-[13px]"
        />
      </div>

      {/* Format toolbar */}
      {editable ? (
        <div className="flex items-center gap-0.5 border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-3 py-1">
          <FormatToggle
            active={Boolean(selectedData?.format?.bold)}
            label="Bold"
            onClick={() =>
              setCell(selectedCell.row, selectedCell.col, selectedData?.raw ?? '', {
                bold: !selectedData?.format?.bold,
              })
            }
          >
            <BoldIcon size={14} />
          </FormatToggle>
          <FormatToggle
            active={Boolean(selectedData?.format?.italic)}
            label="Italic"
            onClick={() =>
              setCell(selectedCell.row, selectedCell.col, selectedData?.raw ?? '', {
                italic: !selectedData?.format?.italic,
              })
            }
          >
            <ItalicIcon size={14} />
          </FormatToggle>
          <span className="mx-1 h-4 w-px bg-[var(--color-paper-edge)]" />
          {(['left', 'center', 'right'] as const).map((align) => (
            <FormatToggle
              key={align}
              active={(selectedData?.format?.align ?? 'left') === align}
              label={`Align ${align}`}
              onClick={() => setCell(selectedCell.row, selectedCell.col, selectedData?.raw ?? '', { align })}
            >
              {align === 'left' ? <AlignLeftIcon size={14} /> : align === 'center' ? <AlignCenterIcon size={14} /> : <AlignRightIcon size={14} />}
            </FormatToggle>
          ))}
        </div>
      ) : null}

      {/* Grid */}
      <div className="chrome-scroll min-h-0 flex-1 overflow-auto bg-[var(--color-paper)]" tabIndex={0} onKeyDown={onKeyDown}>
        <table className="border-separate border-spacing-0 text-[13px]" style={{ tableLayout: 'fixed' }}>
          <thead className="sticky top-0 z-10">
            <tr>
              <th className="sticky left-0 z-20 h-[26px] w-10 border-r border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)]" />
              {Array.from({ length: COLUMN_COUNT }, (_, col) => (
                <th
                  key={col}
                  className={cx(
                    'h-[26px] border-r border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] text-[11px] font-semibold text-[var(--color-ink-soft)]',
                    selectedCell.col === col && 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]',
                  )}
                  style={{ width: COL_WIDTH, minWidth: COL_WIDTH }}
                >
                  {columnToLetters(col)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: ROW_COUNT }, (_, row) => (
              <tr key={row}>
                <th
                  className={cx(
                    'sticky left-0 z-10 border-r border-b border-[var(--color-paper-edge)] bg-[var(--color-paper-sunken)] text-center text-[11px] font-semibold text-[var(--color-ink-soft)] tabular-nums',
                    selectedCell.row === row && 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]',
                  )}
                  style={{ height: ROW_HEIGHT }}
                >
                  {row + 1}
                </th>
                {Array.from({ length: COLUMN_COUNT }, (_, col) => {
                  const isSelected = selectedCell.row === row && selectedCell.col === col;
                  const isEditing = editingCell?.row === row && editingCell?.col === col;
                  const ref = `${columnToLetters(col)}${row + 1}`;
                  const data = cellData(row, col);
                  const value = evaluator.evaluate(ref);

                  return (
                    <td
                      key={col}
                      className={cx(
                        'relative border-r border-b border-[var(--color-paper-edge)] px-1.5 text-[var(--color-ink)]',
                        isSelected && 'z-[1] outline-2 -outline-offset-2 outline-[var(--color-accent)]',
                        data?.format?.bold && 'font-semibold',
                        data?.format?.italic && 'italic',
                      )}
                      style={{ width: COL_WIDTH, minWidth: COL_WIDTH, height: ROW_HEIGHT }}
                      onClick={() => {
                        if (editingCell && !isEditing) commitDraft();
                        setSelectedCell({ row, col });
                      }}
                      onDoubleClick={() => startEditing(row, col)}
                    >
                      {isEditing ? (
                        <input
                          ref={inputRef}
                          type="text"
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onBlur={commitDraft}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              commitDraft();
                              setSelectedCell({ row: row + 1, col });
                            } else if (event.key === 'Escape') {
                              setEditingCell(null);
                            } else if (event.key === 'Tab') {
                              event.preventDefault();
                              commitDraft();
                              setSelectedCell({ row, col: col + 1 });
                            }
                            event.stopPropagation();
                          }}
                          className="absolute inset-0 z-[2] w-full bg-white px-1.5 text-[13px] outline-2 -outline-offset-2 outline-[var(--color-accent)]"
                        />
                      ) : (
                        <span
                          className={cx(
                            'block truncate leading-[26px]',
                            data?.format?.align === 'center' && 'text-center',
                            data?.format?.align === 'right' && 'text-right',
                            isError(value) && 'text-[var(--color-danger)]',
                            String(value ?? '').startsWith('#') && isError(value) && 'font-medium',
                          )}
                        >
                          {formatValue(value as CellValue, data?.format)}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Sheet tabs + formula hint */}
      <div className="flex items-center justify-between border-t border-[var(--color-paper-edge)] bg-[var(--color-paper-raised)] px-2 py-1.5">
        <div className="flex items-center gap-1 overflow-x-auto">
          {sheets.map((sheet) => (
            <button
              key={sheet.id}
              type="button"
              onClick={() => setActiveSheet(sheet.id)}
              className={cx(
                'rounded-t-md border-b-2 px-3 py-1 text-xs whitespace-nowrap transition-colors',
                activeSheet === sheet.id
                  ? 'border-[var(--color-accent)] bg-[var(--color-paper)] font-semibold text-[var(--color-ink)]'
                  : 'border-transparent text-[var(--color-ink-soft)] hover:bg-[var(--color-paper-sunken)]',
              )}
            >
              {sheet.name}
            </button>
          ))}
          {editable ? (
            <button
              type="button"
              className="ml-1 rounded p-1 text-[var(--color-ink-faint)] hover:bg-[var(--color-paper-sunken)] hover:text-[var(--color-ink)]"
              aria-label="Add sheet"
              title="Add sheet"
              onClick={() =>
                sheetDoc.createSheet(doc, `sheet_${Date.now()}`, `Sheet ${sheets.length + 1}`, 'local')
              }
            >
              <PlusIcon size={14} />
            </button>
          ) : null}
        </div>
        <span className="hidden shrink-0 text-[10px] text-[var(--color-ink-faint)] sm:block">
          {FUNCTION_NAMES.length} functions · try =SUM(A1:A5)
        </span>
      </div>
    </div>
  );
}

function FormatToggle({
  active,
  label,
  onClick,
  children,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-active={active}
      onClick={onClick}
      className={cx(
        'rounded p-1.5 transition-colors',
        active
          ? 'bg-[var(--color-accent-soft)] text-[var(--color-accent-ink)]'
          : 'text-[var(--color-ink-soft)] hover:bg-[var(--color-paper-sunken)]',
      )}
    >
      {children}
    </button>
  );
}
