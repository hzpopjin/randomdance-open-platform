import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequestException, ConflictException } from '@nestjs/common';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { Song } from './entities/song.entity';
import { fold, parseTrack, presentTrack, terms, trackIdentity } from './catalog';
import { catalogWorkbook, parseWorkbook } from './catalog-workbook';
import { byteRange } from './catalog-media.service';

const fields = { title: '夜色', artist: 'A+', styles: ['home', 'other'], topic: '宵夜', aliases: ['Midnight'] };
const create = () => Object.assign(new Song(), parseTrack({ ...fields, extras: [{ name: '尾奏' }] }), {
  id: 1, version: 3, archived: false,
});

test('multi-lingual search normalizes aliases without collapsing distinct track identities', () => {
  assert.equal(fold(' ＲＤ—Ｄａｎｃｅ · 组合！'), fold('rd dance组合'));
  assert.equal(trackIdentity(' A  B ', 'Ｃ'), trackIdentity('a b', 'c'));
  assert.notEqual(trackIdentity('A+', 'B'), trackIdentity('A', 'B'));
  assert.notEqual(trackIdentity('A', 'B!'), trackIdentity('A', 'B'));
  for (const values of [['A-B', 'ab'], ['！？'], ['a，b'], [1], Array(21).fill('a')]) {
    assert.throws(() => terms(values), BadRequestException);
  }
});

test('the server owns clip keys and storage. Retiring, reordering and restoring retain the same key', () => {
  const song = create();
  const extra = song.clips[1];
  assert.deepEqual(song.clips.map(c => c.name), ['全曲', '尾奏', '副歌']);
  extra.asset = 'internal.mp3';
  const data = { ...fields, version: 3, extras: [{ key: extra.key, name: '结束', retired: true }] };
  assert.throws(() => parseTrack({ ...data, version: 2 }, song), ConflictException);
  for (const extras of [[], [{ name: '副歌' }], [...data.extras, ...data.extras],
    [{ ...data.extras[0], key: 'foreign' }], [{ ...data.extras[0], asset: 'file' }]]) {
    assert.throws(() => parseTrack({ ...data, extras }, song), BadRequestException);
  }
  Object.assign(song, parseTrack(data, song));
  const view = presentTrack(song, false);
  assert.deepEqual(view.clips.map(c => c.key), ['full', 'hook']);
  assert.ok(!('aliases' in view));
  assert.doesNotMatch(JSON.stringify(presentTrack(song, true)), /internal|asset/);
  Object.assign(song, parseTrack({ ...data, extras: [{ name: '间奏' }, { key: extra.key, name: '结束', retired: false }] }, song));
  assert.deepEqual(song.clips.map(c => c.name), ['全曲', '间奏', '结束', '副歌']);
  assert.equal(song.clips[2].asset, extra.asset);
  assert.equal(presentTrack(song, false).clips[2].preview, true);
});

test('single byte ranges support suffixes and clipping and reject malformed, multiple or empty intervals', () => {
  assert.deepEqual(byteRange('bytes=3-', 10), { start: 3, end: 9 });
  assert.deepEqual(byteRange('bytes=2-100', 10), { start: 2, end: 9 });
  assert.deepEqual(byteRange('bytes=-3', 10), { start: 7, end: 9 });
  assert.deepEqual(byteRange('bytes=-20', 10), { start: 0, end: 9 });
  for (const header of ['bytes=-0', 'bytes=-', 'bytes=10-', 'bytes=3-2', 'bytes=0-1,3-4', 'bits=0-1']) {
    assert.equal(byteRange(header, 10), null);
  }
});

test('catalog sheets round trip selected metadata without media, custom parts or storage handles', async () => {
  const song = create();
  song.clips[1].asset = 'internal.mp3';
  const bytes = await catalogWorkbook([song]);
  const result = await parseWorkbook(bytes);
  assert.deepEqual(result.rows, [{ track: fields, full: '', hook: '' }]);
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  book.worksheets[0].addRow([123, '歌手', '其他,KPOP', '', 'a，b', 'abc.flac', 'abc.mp3']);
  const { rows } = await parseWorkbook(Buffer.from(await book.xlsx.writeBuffer()));
  assert.deepEqual(rows[1], { track: { title: '123', artist: '歌手', styles: ['other', 'kpop'], topic: '', aliases: ['a', 'b'] },
    full: 'abc.flac', hook: 'abc.mp3' });
});

test('invalid, excessive, non-text and path-bearing workbooks are rejected before import', async () => {
  const bytes = await catalogWorkbook([create()]);
  const edits: ((book: ExcelJS.Workbook) => void)[] = [
    book => { book.worksheets[0].getCell('A1').value = '无效表头'; },
    book => { book.worksheets[0].getCell('F2').value = '../song.mp3'; },
    book => { book.worksheets[0].getCell('F2').value = 'file.wav'; },
    book => { book.worksheets[0].getCell('A2').value = { formula: '1+1', result: 2 }; },
    book => { book.worksheets[1].getCell('A1').value = { text: '链接', hyperlink: 'https://example.org/' }; },
    book => { book.worksheets[0].mergeCells('A2:B2'); },
    book => { book.worksheets[0].getCell('A202').value = 'extra'; },
    book => { book.worksheets[0].getCell('H2').value = 'extra'; },
  ];
  for (const edit of edits) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes);
    edit(book);
    await assert.rejects(parseWorkbook(Buffer.from(await book.xlsx.writeBuffer())), BadRequestException);
  }
  const archive = await JSZip.loadAsync(bytes);
  archive.file('xl/notes.xml', Buffer.alloc(8 * 1024 * 1024, 32));
  await assert.rejects(parseWorkbook(await archive.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })), /展开后过大/);
  for (const invalid of [await catalogWorkbook([]), Buffer.from('plain'), Buffer.alloc(1024 ** 2 + 1)]) {
    await assert.rejects(parseWorkbook(invalid), BadRequestException);
  }
});
