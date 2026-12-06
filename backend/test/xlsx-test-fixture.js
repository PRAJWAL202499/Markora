import assert from 'node:assert/strict';
import { buffer } from 'node:stream/consumers';
import { SaxesParser } from 'saxes';
import yauzl from 'yauzl';

export async function readCredentialRows(bytes) {
  const zip = await new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true }, (error, file) => error ? reject(error) : resolve(file));
  });
  const sheet = await new Promise((resolve, reject) => {
    zip.on('error', reject);
    zip.on('end', () => reject(new Error('Missing worksheet')));
    zip.on('entry', (entry) => {
      if (entry.fileName === 'xl/worksheets/sheet1.xml') {
        zip.openReadStream(entry, (error, stream) => error ? reject(error) : resolve(buffer(stream)));
      } else {
        zip.readEntry();
      }
    });
    zip.readEntry();
  });
  zip.close();
  const parser = new SaxesParser();
  const rows = [];
  let text = '';
  let insideText = false;
  parser.on('opentag', (tag) => {
    assert.notEqual(tag.name, 'f');
    if (tag.name === 'row') rows.push([]);
    if (tag.name === 'c') assert.equal(tag.attributes.t, 'inlineStr');
    if (tag.name === 't') {
      text = '';
      insideText = true;
    }
  });
  parser.on('text', (value) => { if (insideText) text += value; });
  parser.on('closetag', (tag) => {
    if (tag.name === 't') {
      rows.at(-1).push(text);
      insideText = false;
    }
  });
  parser.write(sheet.toString('utf8')).close();
  return rows;
}
