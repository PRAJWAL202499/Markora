import { normalize } from 'node:path/posix';
import { buffer } from 'node:stream/consumers';
import { SaxesParser } from 'saxes';
import yauzl from 'yauzl';
import yazl from 'yazl';

export const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const bookType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
const sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeLinks = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageLinks = 'http://schemas.openxmlformats.org/package/2006/relationships';
const workbookPath = 'xl/workbook.xml';
const linksPath = 'xl/_rels/workbook.xml.rels';
const stringsPath = 'xl/sharedStrings.xml';
const maxInflatedBytes = 8 * 1024 * 1024;
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function badWorkbook() {
  throw new Error('Invalid or unsupported XLSX workbook.');
}

function zipParts(bytes) {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, strictFileNames: true }, (error, zip) => {
      if (error) return reject(error);
      const parts = new Map();
      const entries = new Set();
      let total = 0;
      zip.on('error', reject);
      zip.on('end', () => resolve(parts));
      zip.on('entry', async (entry) => {
        try {
          total += entry.uncompressedSize;
          const name = entry.fileName;
          if (zip.entryCount > 128 || total > maxInflatedBytes || entries.has(name)) badWorkbook();
          entries.add(name);
          if ([workbookPath, linksPath, stringsPath].includes(name) || /^xl\/worksheets\/[^/]+\.xml$/.test(name)) {
            const stream = await new Promise((done, fail) => {
              zip.openReadStream(entry, (streamError, input) => streamError ? fail(streamError) : done(input));
            });
            // yauzl validates the actual inflated byte count against the bounded entry size.
            parts.set(name, await buffer(stream));
          }
          zip.readEntry();
        } catch (entryError) {
          zip.close();
          reject(entryError);
        }
      });
      zip.readEntry();
    });
  });
}

function xml(bytes, root, handlers) {
  if (!bytes) badWorkbook();
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  parser.on('doctype', badWorkbook);
  parser.on('opentag', (tag) => {
    if ((stack.length === 0 && tag.local !== root) || stack.length > 40) badWorkbook();
    handlers.open?.(tag, stack.at(-1));
    stack.push(tag.local);
  });
  parser.on('closetag', (tag) => {
    stack.pop();
    handlers.close?.(tag, stack.at(-1));
  });
  const onText = (value) => handlers.text?.(value, stack.at(-1));
  parser.on('text', onText);
  parser.on('cdata', onText);
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  parser.write(new TextDecoder(encoding, { fatal: true }).decode(bytes)).close();
}

const attribute = (tag, name) => tag.attributes[name]?.value;
const decodeExcelText = (value) => value.replace(/_x([0-9a-f]{4})_/gi,
  (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));

function worksheetPath(parts) {
  const sheetIds = [];
  xml(parts.get(workbookPath), 'workbook', {
    open(tag, parent) {
      if (tag.local === 'sheet' && parent === 'sheets') {
        sheetIds.push(Object.values(tag.attributes).find(({ local, uri }) => local === 'id' && uri)?.value);
      }
    },
  });
  if (sheetIds.length !== 1 || !sheetIds[0]) badWorkbook();
  const targets = [];
  xml(parts.get(linksPath), 'Relationships', {
    open(tag, parent) {
      if (tag.local !== 'Relationship' || parent !== 'Relationships' || attribute(tag, 'Id') !== sheetIds[0]) return;
      const target = attribute(tag, 'Target');
      if (!target || attribute(tag, 'TargetMode') === 'External'
          || !attribute(tag, 'Type')?.endsWith('/worksheet')) badWorkbook();
      targets.push(normalize(target.startsWith('/') ? target.slice(1) : 'xl/' + target));
    },
  });
  if (targets.length !== 1 || !/^xl\/worksheets\/[^/]+\.xml$/.test(targets[0])) badWorkbook();
  return targets[0];
}

function sharedStrings(bytes) {
  if (!bytes) return [];
  const strings = [];
  let value = '';
  let phonetics = false;
  xml(bytes, 'sst', {
    open(tag) {
      if (tag.local === 'si') value = '';
      if (tag.local === 'rPh') phonetics = true;
    },
    text(text, tag) {
      if (tag === 't' && !phonetics) value += text;
    },
    close(tag) {
      if (tag.local === 'si') strings.push(decodeExcelText(value));
      if (tag.local === 'rPh') phonetics = false;
    },
  });
  return strings;
}

function cellText(cell, strings) {
  if (cell.formula) return null;
  if (!cell.hasValue) return undefined;
  if (cell.type === 's') {
    if (!/^\d+$/.test(cell.value) || strings[Number(cell.value)] === undefined) badWorkbook();
    return strings[Number(cell.value)];
  }
  if (cell.type === 'inlineStr' || cell.type === 'str') return decodeExcelText(cell.value);
  return null;
}

export async function workbookRows(bytes, maxRows) {
  const parts = await zipParts(bytes);
  const strings = sharedStrings(parts.get(stringsPath));
  const rows = [];
  let row;
  let cell;
  let lastRow = 0;
  let nextColumn = 'A';
  xml(parts.get(worksheetPath(parts)), 'worksheet', {
    open(tag, parent) {
      if (tag.local === 'row' && parent === 'sheetData') {
        const number = attribute(tag, 'r') ?? String(lastRow + 1);
        const index = Number(number);
        if (!/^\d+$/.test(number) || index <= lastRow || index > maxRows) badWorkbook();
        while (rows.length < index - 1) rows.push([]);
        lastRow = index;
        row = [];
        nextColumn = 'A';
      }
      if (tag.local === 'c' && parent === 'row' && row) {
        const ref = attribute(tag, 'r');
        const address = /^([A-Z]{1,3})([1-9]\d*)$/.exec(ref ?? '');
        if (ref && (!address || Number(address[2]) !== lastRow)) badWorkbook();
        const column = address?.[1] ?? nextColumn;
        nextColumn = 'B';
        cell = { column, type: attribute(tag, 't'), value: '', formula: false, hasValue: false, phonetics: false };
      }
      if (cell && tag.local === 'f') cell.formula = true;
      if (cell && ['v', 'is'].includes(tag.local)) cell.hasValue = true;
      if (cell && tag.local === 'rPh') cell.phonetics = true;
    },
    text(value, tag) {
      if (cell && (tag === 'v' || (tag === 't' && !cell.phonetics))) cell.value += value;
    },
    close(tag) {
      if (tag.local === 'rPh' && cell) cell.phonetics = false;
      if (tag.local === 'c' && cell) {
        const value = cellText(cell, strings);
        if (value !== undefined) {
          if (cell.column === 'A' && !Object.hasOwn(row, 0)) row[0] = value;
          else row[1] = value;
        }
        cell = null;
      }
      if (tag.local === 'row' && row) {
        rows.push(row);
        row = null;
      }
    },
  });
  return rows;
}

function xmlText(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function workbookCell(value, column, row) {
  const address = String.fromCharCode(65 + column) + row;
  if (typeof value === 'number') return '<c r="' + address + '"><v>' + value + '</v></c>';
  const escaped = value.replace(/_x[0-9a-f]{4}_/gi, (match) => '_x005F_' + match.slice(1))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '\uFFFD');
  return '<c r="' + address + '" t="inlineStr"><is>'
    + '<t xml:space="preserve">' + xmlText(escaped) + '</t></is></c>';
}

export function createWorkbook(rows, sheetName = 'Employees') {
  const zip = new yazl.ZipFile();
  const result = buffer(zip.outputStream);
  zip.on('error', (error) => zip.outputStream.destroy(error));
  function add(path, content) {
    zip.addBuffer(Buffer.from(xmlHeader + content), path);
  }

  add('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="' + bookType + '"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="' + sheetType + '"/></Types>');
  add('_rels/.rels', '<Relationships xmlns="' + packageLinks + '"><Relationship Id="rId1" Type="'
    + officeLinks + '/officeDocument" Target="' + workbookPath + '"/></Relationships>');
  add(workbookPath, '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + officeLinks + '">'
    + '<sheets><sheet name="' + xmlText(sheetName).replaceAll('"', '&quot;')
    + '" sheetId="1" r:id="rId1"/></sheets></workbook>');
  add(linksPath, '<Relationships xmlns="' + packageLinks + '"><Relationship Id="rId1" Type="'
    + officeLinks + '/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  const sheet = rows.map((values, index) => {
    const row = index + 1;
    return '<row r="' + row + '">' + values.map((value, column) => workbookCell(value, column, row)).join('') + '</row>';
  }).join('');
  add('xl/worksheets/sheet1.xml', '<worksheet xmlns="' + spreadsheet + '"><sheetData>' + sheet + '</sheetData></worksheet>');
  zip.end();
  return result;
}
