import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  applyTemplate,
  createFile,
  deleteFile,
  exportProject,
  findFileByPath,
  languageForPath,
  listFiles,
  moveFile,
  normalisePath,
  readFileContent,
  renameFile,
  replaceFileContent,
  restoreFile,
  TEMPLATES,
} from '../src/code-doc.js';
import {
  addElement,
  createSlide,
  deleteSlide,
  listElements,
  listSlides,
  projectSlideRows,
  removeElement,
  reorderSlide,
  updateElement,
  updateSlide,
  getSpeakerNotes,
} from '../src/deck-doc.js';

const USER = 'usr_dev00000000000000000';

describe('code project paths', () => {
  it('normalises separators and leading slashes', () => {
    expect(normalisePath('src\\index.ts')).toBe('src/index.ts');
    expect(normalisePath('/src/index.ts')).toBe('src/index.ts');
    expect(normalisePath('src//deep///file.py')).toBe('src/deep/file.py');
  });

  it('rejects path traversal — this string reaches the sandbox filesystem', () => {
    expect(() => normalisePath('../../../etc/passwd')).toThrow();
    expect(() => normalisePath('src/../../secrets')).toThrow();
    expect(() => normalisePath('./hidden')).toThrow();
    expect(() => normalisePath('')).toThrow();
    expect(() => normalisePath('   ')).toThrow();
  });

  it('infers language from the extension', () => {
    expect(languageForPath('main.py')).toBe('python');
    expect(languageForPath('index.tsx')).toBe('typescript');
    expect(languageForPath('Main.java')).toBe('java');
    expect(languageForPath('a.cpp')).toBe('cpp');
    expect(languageForPath('query.sql')).toBe('sql');
    expect(languageForPath('README')).toBe('plaintext');
  });
});

describe('code project files', () => {
  it('creates a file with content and infers its language', () => {
    const doc = new Y.Doc();
    const file = createFile(doc, { id: 'cfl_1', path: 'main.py', content: 'print(1)', userId: USER });

    expect(file.language).toBe('python');
    expect(readFileContent(doc, 'cfl_1')).toBe('print(1)');
    expect(listFiles(doc)).toHaveLength(1);
  });

  it('refuses duplicate paths', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'main.py', userId: USER });
    expect(() => createFile(doc, { id: 'cfl_2', path: 'main.py', userId: USER })).toThrow(/already exists/);
  });

  it('renames a file and updates its language', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'notes.txt', userId: USER });

    renameFile(doc, 'cfl_1', 'script.py', USER);
    const file = findFileByPath(doc, 'script.py')!;
    expect(file.language).toBe('python');
    expect(findFileByPath(doc, 'notes.txt')).toBeNull();
  });

  it('refuses to rename onto an existing path', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'a.py', userId: USER });
    createFile(doc, { id: 'cfl_2', path: 'b.py', userId: USER });
    expect(() => renameFile(doc, 'cfl_1', 'b.py', USER)).toThrow(/already exists/);
  });

  it('soft-deletes and restores files', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'a.py', content: 'x = 1', userId: USER });

    deleteFile(doc, 'cfl_1', USER);
    expect(listFiles(doc)).toHaveLength(0);
    expect(listFiles(doc, { includeDeleted: true })).toHaveLength(1);
    // Content survives the soft delete so a restore is lossless.
    expect(readFileContent(doc, 'cfl_1')).toBe('x = 1');

    restoreFile(doc, 'cfl_1', USER);
    expect(listFiles(doc)).toHaveLength(1);
  });

  it('reorders files without renumbering siblings', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'a.py', userId: USER });
    createFile(doc, { id: 'cfl_2', path: 'b.py', userId: USER });
    createFile(doc, { id: 'cfl_3', path: 'c.py', userId: USER });

    const before = listFiles(doc).map((f) => f.order);
    moveFile(doc, 'cfl_3', null);

    expect(listFiles(doc).map((f) => f.path)).toEqual(['c.py', 'a.py', 'b.py']);
    // a.py and b.py must keep their original keys.
    const after = new Map(listFiles(doc).map((f) => [f.path, f.order]));
    expect(after.get('a.py')).toBe(before[0]);
    expect(after.get('b.py')).toBe(before[1]);
  });
});

describe('code text editing', () => {
  it('applies a minimal diff instead of replacing everything', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'a.js', content: 'const a = 1;\nconst b = 2;\n', userId: USER });

    const text = doc.getText('text:cfl_1');
    let deletedChars = 0;
    text.observe((event) => {
      for (const change of event.changes.delta) {
        if (typeof change.delete === 'number') deletedChars += change.delete;
      }
    });

    replaceFileContent(doc, 'cfl_1', 'const a = 1;\nconst b = 3;\n');

    expect(readFileContent(doc, 'cfl_1')).toBe('const a = 1;\nconst b = 3;\n');
    // Only the single changed character should be deleted, not the whole file.
    expect(deletedChars).toBe(1);
  });

  it('is a no-op when the content is unchanged', () => {
    const doc = new Y.Doc();
    createFile(doc, { id: 'cfl_1', path: 'a.js', content: 'same', userId: USER });

    let changes = 0;
    doc.getText('text:cfl_1').observe(() => (changes += 1));
    replaceFileContent(doc, 'cfl_1', 'same');

    expect(changes).toBe(0);
  });

  it('merges two developers typing in the same file', () => {
    const a = new Y.Doc();
    createFile(a, { id: 'cfl_1', path: 'main.py', content: 'def main():\n    pass\n', userId: USER });
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    a.getText('text:cfl_1').insert(0, '# Rahul\n');
    b.getText('text:cfl_1').insert(b.getText('text:cfl_1').length, 'main()\n');

    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));

    const merged = readFileContent(a, 'cfl_1');
    expect(merged).toBe(readFileContent(b, 'cfl_1'));
    expect(merged).toContain('# Rahul');
    expect(merged).toContain('main()');
    expect(merged).toContain('def main():');
  });
});

describe('code templates', () => {
  it('scaffolds every declared template', () => {
    for (const name of Object.keys(TEMPLATES)) {
      const doc = new Y.Doc();
      let counter = 0;
      const template = applyTemplate(doc, name, () => `cfl_${counter++}`, USER);

      const files = listFiles(doc);
      expect(files.length, `${name} produced no files`).toBe(template.files.length);
      expect(findFileByPath(doc, template.entryPath), `${name} is missing its entry file`).not.toBeNull();
    }
  });

  it('falls back to blank for an unknown template name', () => {
    const doc = new Y.Doc();
    applyTemplate(doc, 'does-not-exist', () => 'cfl_1', USER);
    expect(listFiles(doc)).toHaveLength(1);
  });

  it('exports a flat project snapshot for the sandbox', () => {
    const doc = new Y.Doc();
    let counter = 0;
    applyTemplate(doc, 'web', () => `cfl_${counter++}`, USER);

    const exported = exportProject(doc);
    expect(exported.map((f) => f.path).sort()).toEqual(['app.js', 'index.html', 'styles.css']);
    expect(exported.find((f) => f.path === 'index.html')!.content).toContain('<!doctype html>');
  });
});

describe('presentation deck', () => {
  const makeId = (() => {
    let n = 0;
    return () => `el_${n++}`;
  })();

  it('creates a slide with layout placeholders', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', layout: 'title-content', title: 'Gravitation', userId: USER, makeElementId: makeId });

    const slides = listSlides(doc);
    expect(slides).toHaveLength(1);
    expect(slides[0]!.layout).toBe('title-content');

    const elements = listElements(doc, 'sld_1');
    expect(elements).toHaveLength(2);
    expect(elements.find((e) => e.placeholder === 'title')?.text).toBe('Gravitation');
    expect(elements.find((e) => e.placeholder === 'body')).toBeDefined();
  });

  it('creates a blank slide with no placeholders', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', layout: 'blank', userId: USER, makeElementId: makeId });
    expect(listElements(doc, 'sld_1')).toHaveLength(0);
  });

  it('inserts a slide after a specific one', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', userId: USER, makeElementId: makeId });
    createSlide(doc, { id: 'sld_2', userId: USER, makeElementId: makeId });
    createSlide(doc, { id: 'sld_middle', afterSlideId: 'sld_1', userId: USER, makeElementId: makeId });

    expect(listSlides(doc).map((s) => s.id)).toEqual(['sld_1', 'sld_middle', 'sld_2']);
  });

  it('reorders and soft-deletes slides', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', userId: USER, makeElementId: makeId });
    createSlide(doc, { id: 'sld_2', userId: USER, makeElementId: makeId });
    createSlide(doc, { id: 'sld_3', userId: USER, makeElementId: makeId });

    reorderSlide(doc, 'sld_3', null);
    expect(listSlides(doc).map((s) => s.id)).toEqual(['sld_3', 'sld_1', 'sld_2']);

    deleteSlide(doc, 'sld_1', USER);
    expect(listSlides(doc).map((s) => s.id)).toEqual(['sld_3', 'sld_2']);
    expect(listSlides(doc, { includeDeleted: true })).toHaveLength(3);
  });

  it('adds, updates and removes elements', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', layout: 'blank', userId: USER, makeElementId: makeId });

    addElement(
      doc,
      'sld_1',
      {
        id: 'el_shape',
        type: 'shape',
        x: 100,
        y: 100,
        width: 200,
        height: 150,
        rotation: 0,
        style: { fill: '#ff0000' },
        shape: 'rectangle',
        placeholder: null,
        createdBy: USER,
      },
      USER,
    );

    expect(listElements(doc, 'sld_1')).toHaveLength(1);
    expect(listElements(doc, 'sld_1')[0]!.style.fill).toBe('#ff0000');
    // Defaults must be filled in around the partial style.
    expect(listElements(doc, 'sld_1')[0]!.style.strokeWidth).toBe(2);

    updateElement(doc, 'sld_1', 'el_shape', { x: 400, style: { stroke: '#0000ff' } }, USER);
    const updated = listElements(doc, 'sld_1')[0]!;
    expect(updated.x).toBe(400);
    expect(updated.style.stroke).toBe('#0000ff');
    expect(updated.style.fill).toBe('#ff0000');

    expect(removeElement(doc, 'sld_1', 'el_shape')).toBe(true);
    expect(listElements(doc, 'sld_1')).toHaveLength(0);
  });

  it('merges speaker notes character-by-character', () => {
    const a = new Y.Doc();
    createSlide(a, { id: 'sld_1', userId: USER, makeElementId: makeId });
    const b = new Y.Doc();
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));

    getSpeakerNotes(a, 'sld_1').insert(0, 'Explain F=ma. ');
    getSpeakerNotes(b, 'sld_1').insert(0, 'Ask for questions. ');

    Y.applyUpdate(b, Y.encodeStateAsUpdate(a, Y.encodeStateVector(b)));
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b, Y.encodeStateVector(a)));

    const notes = getSpeakerNotes(a, 'sld_1').toString();
    expect(notes).toBe(getSpeakerNotes(b, 'sld_1').toString());
    expect(notes).toContain('F=ma');
    expect(notes).toContain('questions');
  });

  it('projects slide rows, deriving titles from placeholders', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', layout: 'title-content', title: 'Newton', userId: USER, makeElementId: makeId });
    getSpeakerNotes(doc, 'sld_1').insert(0, 'Remember the worked example.');

    const rows = projectSlideRows(doc);
    expect(rows[0]).toMatchObject({ id: 'sld_1', title: 'Newton' });
    expect(rows[0]!.speakerNotes).toBe('Remember the worked example.');
  });

  it('derives a title from the placeholder when the slide has none', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', layout: 'title-content', userId: USER, makeElementId: makeId });
    const titleElement = listElements(doc, 'sld_1').find((e) => e.placeholder === 'title')!;
    updateElement(doc, 'sld_1', titleElement.id, { text: 'Derived heading' }, USER);

    expect(projectSlideRows(doc)[0]!.title).toBe('Derived heading');
  });

  it('protects immutable slide fields on update', () => {
    const doc = new Y.Doc();
    createSlide(doc, { id: 'sld_1', userId: USER, makeElementId: makeId });
    updateSlide(doc, 'sld_1', { id: 'sld_hacked', createdBy: 'usr_evil' } as never, USER);

    expect(listSlides(doc)[0]!.id).toBe('sld_1');
    expect(listSlides(doc)[0]!.createdBy).toBe(USER);
  });
});
