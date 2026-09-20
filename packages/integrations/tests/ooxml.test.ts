import { inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  buildDocx,
  buildPptx,
  buildXlsx,
  buildZip,
  columnName,
  escapeXml,
  sanitiseFileName,
  withOfficeExtension,
} from '../src/ooxml.js';

/**
 * A minimal ZIP reader used only by these tests.
 *
 * The point of parsing the archive back out is that a malformed package does
 * not throw when it is built — it throws when Word opens it. Verifying the
 * central directory and inflating every entry here is what turns a silent
 * production failure into a test failure.
 */
function readZip(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();

  // Locate the end-of-central-directory record by scanning backwards.
  let eocd = -1;
  for (let i = buffer.length - 22; i >= 0; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('No end-of-central-directory record found.');

  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let i = 0; i < entryCount; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error(`Bad central directory header at entry ${i}.`);
    }

    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');

    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`Bad local header for "${name}".`);
    }

    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const raw = buffer.subarray(dataStart, dataStart + compressedSize);

    const data = method === 8 ? inflateRawSync(raw) : raw;
    if (data.length !== uncompressedSize) {
      throw new Error(`Size mismatch for "${name}".`);
    }

    entries.set(name, data);
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

describe('buildZip', () => {
  it('produces an archive that parses back to the same content', () => {
    const zip = buildZip([
      { name: 'a.txt', data: Buffer.from('hello') },
      { name: 'nested/b.txt', data: Buffer.from('world') },
    ]);

    const entries = readZip(zip);
    expect(entries.size).toBe(2);
    expect(entries.get('a.txt')!.toString()).toBe('hello');
    expect(entries.get('nested/b.txt')!.toString()).toBe('world');
  });

  it('handles content larger than the deflate window', () => {
    const big = Buffer.from('repeating-content-'.repeat(5000));
    const entries = readZip(buildZip([{ name: 'big.bin', data: big }]));
    expect(entries.get('big.bin')!.equals(big)).toBe(true);
  });

  it('handles an empty payload', () => {
    const entries = readZip(buildZip([{ name: 'empty.txt', data: Buffer.alloc(0) }]));
    expect(entries.get('empty.txt')!.length).toBe(0);
  });
});

describe('buildDocx', () => {
  it('writes the parts Word requires', () => {
    const entries = readZip(buildDocx({ title: 'Project Proposal' }));

    expect([...entries.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml',
    ]);
  });

  it('puts the title into the document body', () => {
    const entries = readZip(buildDocx({ title: 'Physics Notes' }));
    const document = entries.get('word/document.xml')!.toString();

    expect(document).toContain('Physics Notes');
    expect(document).toContain('<w:body>');
    expect(document).toContain('<w:sectPr>');
  });

  it('declares the main part in [Content_Types]', () => {
    const entries = readZip(buildDocx({ title: 'x' }));
    const types = entries.get('[Content_Types].xml')!.toString();

    expect(types).toContain('/word/document.xml');
    expect(types).toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
    );
  });

  it('escapes markup in the title', () => {
    const entries = readZip(buildDocx({ title: 'a <b> & "c"' }));
    const document = entries.get('word/document.xml')!.toString();

    expect(document).toContain('a &lt;b&gt; &amp; &quot;c&quot;');
    expect(document).not.toContain('<b>');
  });

  it('emits a valid empty paragraph when there is no content', () => {
    const entries = readZip(buildDocx());
    expect(entries.get('word/document.xml')!.toString()).toContain('<w:p/>');
  });

  it('writes one paragraph per body line', () => {
    const entries = readZip(buildDocx({ body: 'one\ntwo\nthree' }));
    const document = entries.get('word/document.xml')!.toString();

    expect(document.match(/<w:p>/g)).toHaveLength(3);
  });
});

describe('buildXlsx', () => {
  it('writes the parts Excel requires', () => {
    const entries = readZip(buildXlsx());

    expect([...entries.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
  });

  it('names the sheet', () => {
    const entries = readZip(buildXlsx({ sheetName: 'Budget' }));
    expect(entries.get('xl/workbook.xml')!.toString()).toContain('name="Budget"');
  });

  it('writes numbers as numbers and text as inline strings', () => {
    const entries = readZip(buildXlsx({ rows: [['Item', 'Cost'], ['Pencils', '12.5']] }));
    const sheet = entries.get('xl/worksheets/sheet1.xml')!.toString();

    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">Item</t></is></c>');
    // A numeric cell must not be an inline string, or SUM() would ignore it.
    expect(sheet).toContain('<c r="B2"><v>12.5</v></c>');
  });

  it('truncates a sheet name to Excel’s 31-character limit', () => {
    const entries = readZip(buildXlsx({ sheetName: 'x'.repeat(50) }));
    const workbook = entries.get('xl/workbook.xml')!.toString();

    expect(workbook).toContain(`name="${'x'.repeat(31)}"`);
  });

  it('skips empty cells rather than writing blank nodes', () => {
    const entries = readZip(buildXlsx({ rows: [['a', '', 'c']] }));
    const sheet = entries.get('xl/worksheets/sheet1.xml')!.toString();

    expect(sheet).toContain('<c r="A1"');
    expect(sheet).not.toContain('<c r="B1"');
    expect(sheet).toContain('<c r="C1"');
  });
});

describe('buildPptx', () => {
  it('writes the full master/layout/slide chain PowerPoint requires', () => {
    const entries = readZip(buildPptx({ title: 'Kickoff' }));

    expect([...entries.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'ppt/_rels/presentation.xml.rels',
      'ppt/presentation.xml',
      'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
      'ppt/slideLayouts/slideLayout1.xml',
      'ppt/slideMasters/_rels/slideMaster1.xml.rels',
      'ppt/slideMasters/slideMaster1.xml',
      'ppt/slides/_rels/slide1.xml.rels',
      'ppt/slides/slide1.xml',
      'ppt/theme/theme1.xml',
    ]);
  });

  it('puts the title on the slide', () => {
    const entries = readZip(buildPptx({ title: 'Quarterly Review' }));
    expect(entries.get('ppt/slides/slide1.xml')!.toString()).toContain('Quarterly Review');
  });

  it('references the master and the slide from the presentation part', () => {
    const entries = readZip(buildPptx({ title: 'x' }));
    const presentation = entries.get('ppt/presentation.xml')!.toString();

    expect(presentation).toContain('<p:sldMasterIdLst>');
    expect(presentation).toContain('<p:sldIdLst>');
    expect(presentation).toContain('<p:sldSz');
  });

  it('includes a theme with a colour and font scheme', () => {
    const entries = readZip(buildPptx({ title: 'x' }));
    const theme = entries.get('ppt/theme/theme1.xml')!.toString();

    expect(theme).toContain('<a:clrScheme');
    expect(theme).toContain('<a:fontScheme');
    expect(theme).toContain('<a:fmtScheme');
  });
});

describe('columnName', () => {
  it('maps indices to spreadsheet letters', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnName(27)).toBe('AB');
    expect(columnName(51)).toBe('AZ');
    expect(columnName(52)).toBe('BA');
    expect(columnName(701)).toBe('ZZ');
    expect(columnName(702)).toBe('AAA');
  });
});

describe('escapeXml', () => {
  it('escapes every character that would break a document', () => {
    expect(escapeXml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&apos;');
  });

  it('leaves ordinary text untouched', () => {
    expect(escapeXml('Rahul’s notes — 2026')).toBe('Rahul’s notes — 2026');
  });
});

describe('withOfficeExtension', () => {
  it('appends the extension when missing', () => {
    expect(withOfficeExtension('Report', '.docx')).toBe('Report.docx');
  });

  it('does not double an extension the user typed', () => {
    expect(withOfficeExtension('Report.docx', '.docx')).toBe('Report.docx');
    expect(withOfficeExtension('Report.DOCX', '.docx')).toBe('Report.DOCX');
  });

  it('falls back to a name when given whitespace', () => {
    expect(withOfficeExtension('   ', '.xlsx')).toBe('Untitled.xlsx');
  });
});

describe('sanitiseFileName', () => {
  it('strips characters OneDrive rejects', () => {
    expect(sanitiseFileName('a<b>c:d"e/f\\g|h?i*j')).toBe('abcdefghij');
  });

  it('strips control characters', () => {
    expect(sanitiseFileName('name\u0000with\u001fcontrols')).toBe('namewithcontrols');
  });

  it('strips a leading dot so the file is not hidden', () => {
    expect(sanitiseFileName('...hidden')).toBe('hidden');
  });

  it('falls back when nothing survives', () => {
    expect(sanitiseFileName('///')).toBe('Untitled');
  });

  it('caps the length', () => {
    expect(sanitiseFileName('a'.repeat(500)).length).toBe(200);
  });
});
