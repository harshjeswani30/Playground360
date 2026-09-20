import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createObject,
  deleteObject,
  readAllObjects,
  readObjectById,
  restoreObject,
  updateObject,
  bringToFront,
  sendToBack,
  bringAbove,
  translateObjects,
  scaleObjects,
  assignFrame,
  projectToRows,
  countObjects,
  encodeSnapshot,
  docFromSnapshot,
} from '../src/canvas-doc.js';

const USER_A = 'usr_teacher00000000000000';
const USER_B = 'usr_student00000000000000';

function newDoc(): Y.Doc {
  return new Y.Doc();
}

function addRect(doc: Y.Doc, id: string, userId = USER_A, x = 0, y = 0) {
  return createObject(doc, {
    id,
    type: 'rectangle',
    x,
    y,
    width: 100,
    height: 80,
    userId,
  });
}

/** Bidirectionally syncs two docs the way the realtime server would. */
function sync(a: Y.Doc, b: Y.Doc): void {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));
}

describe('canvas document basics', () => {
  it('creates and reads an object', () => {
    const doc = newDoc();
    const created = addRect(doc, 'obj_1');

    expect(created.type).toBe('rectangle');
    expect(created.createdBy).toBe(USER_A);
    expect(created.deleted).toBe(false);
    expect(readObjectById(doc, 'obj_1')?.id).toBe('obj_1');
    expect(readAllObjects(doc)).toHaveLength(1);
  });

  it('merges style patches instead of replacing the whole style', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');

    updateObject(doc, 'obj_1', { style: { stroke: '#ff0000' } }, USER_B);
    const object = readObjectById(doc, 'obj_1')!;

    expect(object.style.stroke).toBe('#ff0000');
    // strokeWidth came from the defaults and must survive the patch.
    expect(object.style.strokeWidth).toBe(2);
    expect(object.updatedBy).toBe(USER_B);
  });

  it('refuses to rewrite identity fields', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');

    updateObject(doc, 'obj_1', { id: 'obj_hacked', type: 'ellipse', createdBy: USER_B } as never, USER_B);
    const object = readObjectById(doc, 'obj_1')!;

    expect(object.id).toBe('obj_1');
    expect(object.type).toBe('rectangle');
    expect(object.createdBy).toBe(USER_A);
  });

  it('soft-deletes and restores, preserving provenance', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');

    deleteObject(doc, 'obj_1', USER_B);
    expect(readAllObjects(doc)).toHaveLength(0);
    expect(readAllObjects(doc, { includeDeleted: true })).toHaveLength(1);
    expect(readObjectById(doc, 'obj_1')?.deletedBy).toBe(USER_B);

    restoreObject(doc, 'obj_1', USER_A);
    expect(readAllObjects(doc)).toHaveLength(1);
    expect(readObjectById(doc, 'obj_1')?.deletedBy).toBeNull();
  });

  it('counts only live objects by default', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    addRect(doc, 'obj_2');
    deleteObject(doc, 'obj_2', USER_A);

    expect(countObjects(doc)).toBe(1);
    expect(countObjects(doc, { includeDeleted: true })).toBe(2);
  });
});

describe('concurrent editing', () => {
  it('merges two users creating different objects', () => {
    const teacher = newDoc();
    const student = newDoc();

    addRect(teacher, 'obj_teacher', USER_A);
    addRect(student, 'obj_student', USER_B);
    sync(teacher, student);

    expect(readAllObjects(teacher)).toHaveLength(2);
    expect(readAllObjects(student)).toHaveLength(2);
    expect(readAllObjects(teacher).map((o) => o.id).sort()).toEqual(['obj_student', 'obj_teacher']);
  });

  it('merges two users editing different properties of the same object', () => {
    const a = newDoc();
    addRect(a, 'obj_1');
    const b = docFromSnapshot(encodeSnapshot(a));

    // A moves it; B recolours it. Neither should clobber the other.
    updateObject(a, 'obj_1', { x: 500 }, USER_A);
    updateObject(b, 'obj_1', { style: { stroke: '#00ff00' } }, USER_B);
    sync(a, b);

    const merged = readObjectById(a, 'obj_1')!;
    expect(merged.x).toBe(500);
    expect(merged.style.stroke).toBe('#00ff00');
    expect(readObjectById(b, 'obj_1')!.x).toBe(500);
  });

  it('converges to one value when both users set the same property', () => {
    const a = newDoc();
    addRect(a, 'obj_1');
    const b = docFromSnapshot(encodeSnapshot(a));

    updateObject(a, 'obj_1', { x: 100 }, USER_A);
    updateObject(b, 'obj_1', { x: 900 }, USER_B);
    sync(a, b);

    // Last-writer-wins by client id — the requirement is convergence, not a
    // specific winner.
    expect(readObjectById(a, 'obj_1')!.x).toBe(readObjectById(b, 'obj_1')!.x);
    expect([100, 900]).toContain(readObjectById(a, 'obj_1')!.x);
  });

  it('survives an offline edit followed by a reconnect', () => {
    const online = newDoc();
    addRect(online, 'obj_1');
    const offline = docFromSnapshot(encodeSnapshot(online));

    // Offline client keeps working while the other side also changes.
    addRect(offline, 'obj_offline', USER_B, 300, 300);
    updateObject(offline, 'obj_1', { y: 42 }, USER_B);
    addRect(online, 'obj_online', USER_A, 600, 0);

    sync(online, offline);

    const ids = readAllObjects(online).map((o) => o.id).sort();
    expect(ids).toEqual(['obj_1', 'obj_offline', 'obj_online']);
    expect(readObjectById(online, 'obj_1')!.y).toBe(42);
  });

  it('does not resurrect an object deleted on the other side', () => {
    const a = newDoc();
    addRect(a, 'obj_1');
    const b = docFromSnapshot(encodeSnapshot(a));

    deleteObject(a, 'obj_1', USER_A);
    updateObject(b, 'obj_1', { x: 99 }, USER_B);
    sync(a, b);

    expect(readObjectById(a, 'obj_1')!.deleted).toBe(true);
    expect(readObjectById(b, 'obj_1')!.deleted).toBe(true);
    expect(readAllObjects(a)).toHaveLength(0);
  });
});

describe('z-ordering', () => {
  it('keeps objects in creation order by default', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    addRect(doc, 'obj_2');
    addRect(doc, 'obj_3');

    expect(readAllObjects(doc).map((o) => o.id)).toEqual(['obj_1', 'obj_2', 'obj_3']);
  });

  it('brings an object to the front and sends it to the back', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    addRect(doc, 'obj_2');
    addRect(doc, 'obj_3');

    bringToFront(doc, 'obj_1', USER_A);
    expect(readAllObjects(doc).map((o) => o.id)).toEqual(['obj_2', 'obj_3', 'obj_1']);

    sendToBack(doc, 'obj_3', USER_A);
    expect(readAllObjects(doc).map((o) => o.id)).toEqual(['obj_3', 'obj_2', 'obj_1']);
  });

  it('inserts directly above a specific object', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    addRect(doc, 'obj_2');
    addRect(doc, 'obj_3');

    bringAbove(doc, 'obj_3', 'obj_1', USER_A);
    expect(readAllObjects(doc).map((o) => o.id)).toEqual(['obj_1', 'obj_3', 'obj_2']);
  });

  it('reorders concurrently without either user renumbering the other', () => {
    const a = newDoc();
    addRect(a, 'obj_1');
    addRect(a, 'obj_2');
    addRect(a, 'obj_3');
    const b = docFromSnapshot(encodeSnapshot(a));

    bringToFront(a, 'obj_1', USER_A);
    bringToFront(b, 'obj_2', USER_B);
    sync(a, b);

    const orderA = readAllObjects(a).map((o) => o.id);
    const orderB = readAllObjects(b).map((o) => o.id);
    expect(orderA).toEqual(orderB);
    expect(orderA).toHaveLength(3);
    // obj_3 was untouched by both, so it must not have ended on top.
    expect(orderA[orderA.length - 1]).not.toBe('obj_3');
  });
});

describe('batch geometry', () => {
  it('translates several objects in one transaction', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1', USER_A, 0, 0);
    addRect(doc, 'obj_2', USER_A, 100, 100);

    translateObjects(doc, ['obj_1', 'obj_2'], 50, -25, USER_A);

    expect(readObjectById(doc, 'obj_1')).toMatchObject({ x: 50, y: -25 });
    expect(readObjectById(doc, 'obj_2')).toMatchObject({ x: 150, y: 75 });
  });

  it('skips locked objects when translating', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1', USER_A, 0, 0);
    updateObject(doc, 'obj_1', { locked: true }, USER_A);

    translateObjects(doc, ['obj_1'], 50, 50, USER_B);
    expect(readObjectById(doc, 'obj_1')).toMatchObject({ x: 0, y: 0 });
  });

  it('translates stroke points along with the bounding box', () => {
    const doc = newDoc();
    createObject(doc, {
      id: 'obj_pen',
      type: 'pen',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      userId: USER_A,
      data: { points: [{ x: 0, y: 0, p: 0.5 }, { x: 10, y: 10, p: 0.5 }] },
    });

    translateObjects(doc, ['obj_pen'], 100, 200, USER_A);
    const object = readObjectById(doc, 'obj_pen') as unknown as { points: { x: number; y: number }[] };

    expect(object.points[0]).toMatchObject({ x: 100, y: 200 });
    expect(object.points[1]).toMatchObject({ x: 110, y: 210 });
  });

  it('scales about an anchor', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1', USER_A, 100, 100);

    scaleObjects(doc, ['obj_1'], { x: 0, y: 0 }, 2, 2, USER_A);
    expect(readObjectById(doc, 'obj_1')).toMatchObject({ x: 200, y: 200, width: 200, height: 160 });
  });
});

describe('frames', () => {
  it('assigns a frame to a participant and clears the assignment', () => {
    const doc = newDoc();
    createObject(doc, {
      id: 'frm_12',
      type: 'frame',
      x: 0,
      y: 0,
      width: 800,
      height: 600,
      userId: USER_A,
      data: { name: 'Frame 12' },
    });

    expect(assignFrame(doc, 'frm_12', USER_B, USER_A)).toBe(true);
    expect((readObjectById(doc, 'frm_12') as { assignedToId?: string }).assignedToId).toBe(USER_B);

    assignFrame(doc, 'frm_12', null, USER_A);
    expect((readObjectById(doc, 'frm_12') as { assignedToId?: string | null }).assignedToId).toBeNull();
  });

  it('refuses to assign a non-frame object', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    expect(assignFrame(doc, 'obj_1', USER_B, USER_A)).toBe(false);
  });
});

describe('row projection', () => {
  it('projects searchable metadata for SQL queries', () => {
    const doc = newDoc();
    createObject(doc, {
      id: 'obj_text',
      type: 'text',
      x: 10,
      y: 20,
      width: 300,
      height: 60,
      userId: USER_A,
      data: { text: "Newton's Second Law" },
    });
    createObject(doc, {
      id: 'obj_doc',
      type: 'document',
      x: 0,
      y: 0,
      width: 600,
      height: 400,
      userId: USER_B,
      data: { appId: 'doc_abc', title: 'Lab Report' },
    });

    const rows = projectToRows(doc);
    const textRow = rows.find((row) => row.id === 'obj_text')!;
    const docRow = rows.find((row) => row.id === 'obj_doc')!;

    expect(textRow.preview).toBe("Newton's Second Law");
    expect(textRow.createdById).toBe(USER_A);
    expect(docRow.appId).toBe('doc_abc');
    expect(docRow.appKind).toBe('document');
    expect(docRow.name).toBe('Lab Report');
  });
});

describe('snapshots', () => {
  it('round-trips a document through a binary snapshot', () => {
    const doc = newDoc();
    addRect(doc, 'obj_1');
    addRect(doc, 'obj_2');
    updateObject(doc, 'obj_1', { x: 777 }, USER_A);

    const restored = docFromSnapshot(encodeSnapshot(doc));

    expect(readAllObjects(restored)).toHaveLength(2);
    expect(readObjectById(restored, 'obj_1')!.x).toBe(777);
  });

  it('returns an empty document for a null snapshot', () => {
    expect(readAllObjects(docFromSnapshot(null))).toHaveLength(0);
    expect(readAllObjects(docFromSnapshot(new Uint8Array()))).toHaveLength(0);
  });
});
