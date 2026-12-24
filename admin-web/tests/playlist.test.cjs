const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

// Both files are pure (all imports are erased TypeScript types).
function load(name) {
  const source = readFileSync('src/utils/' + name + '.ts', 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const api = {};
  new Function('exports', outputText)(api);
  return api;
}
const { pickTrack, validateSelection, toEntry } = load('playlist');
const { parseRows, pairFiles } = load('importTracks');
const song = { id: 4, version: 1, title: '曙光', artist: 'Zero', styles: ['home', 'other'], clips: [{ key: 'hook' }, { key: 'bridge' }] };
const manual = { key: 'manual', category: 'home', title: '手填旋律', artist: '', clip: 'instruction',
  instruction: ' 第一段 ', note: ' 备注 ', reference: ' 分P 2 ' };

test('changing the clip retains position and original input while refreshing track metadata', () => {
  const list = pickTrack([], song, 'hook');
  list[0].reference = ' 分P 2 ';
  list[0].note = ' 备注 ';
  const selected = pickTrack([...list, manual], { ...song, version: 2 }, 'bridge');
  assert.equal(validateSelection(selected), undefined);
  assert.equal(selected.length, 2);
  assert.equal(selected[1], manual);
  assert.deepEqual(toEntry(selected[0]), { trackId: 4, version: 2, clip: 'bridge', reference: ' 分P 2 ', note: ' 备注 ' });
  assert.equal(toEntry(manual).instruction, ' 第一段 ');
  assert.equal('instruction' in toEntry({ ...manual, clip: 'full' }), false);
  assert.equal(list[0].clip, 'hook');
});

test('missing metadata, normalized duplicates, unknown clips and excessive selections are blocked', () => {
  assert.match(validateSelection([{ ...manual, category: 'kpop' }]), /歌手/);
  assert.match(validateSelection([{ ...manual, instruction: '   ' }]), /段落/);
  assert.match(validateSelection(pickTrack([], song, 'old')), /重选/);
  assert.match(validateSelection(pickTrack([{ ...manual, title: ' 曙光', artist: 'ＺＥＲＯ' }], song, 'hook')), /已在/);
  assert.match(validateSelection(Array(51).fill(manual)), /50/);
  assert.match(validateSelection([]), /50/);
});

test('pasted spreadsheets support headers, empty columns, multiple styles and optional file names', () => {
  const rows = parseRows('歌名\t歌手\t分类\t关联词\t歌曲别名\t全曲文件名\t副歌文件名\r\n曙光\tZero\t宅舞,KPOP\t云间\t晨，光\tfull.flac\tshort.mp3\r\n其他歌\tOther');
  assert.deepEqual(rows[0], { track: { title: '曙光', artist: 'Zero', styles: ['home', 'kpop'], topic: '云间', aliases: ['晨', '光'] },
    full: 'full.flac', hook: 'short.mp3' });
  assert.deepEqual(rows[1].track.styles, []);
  for (const raw of ['歌名\t歌手', '歌名', '1\tA\tbad', '1\tA\t\t\t\t../song.mp3', '1\tA\t\t\t\t\t\t8', '1\tA\n'.repeat(201)]) {
    assert.throws(() => parseRows(raw));
  }
});

test('paired full/hook files preserve row order and reject duplicate, unused or missing uploads', () => {
  const file = (name, size = 4) => ({ name, size });
  const first = file('café.MP3');
  const second = file('short.flac');
  const rows = parseRows('A\tB\t\t\t\tcafe\u0301.MP3\nC\tD\t\t\t\t\tshort.flac');
  assert.deepEqual(pairFiles(rows, { full: [first], hook: [second] }), { errors: [], pairs: [
    { index: 0, part: 'full', file: first }, { index: 1, part: 'hook', file: second },
  ] });
  const { errors } = pairFiles([...rows, rows[0]], { full: [first, first, file('bad.wav'), file('large.mp3', 32 * 1024 * 1024)], hook: [] });
  for (const reason of ['同名文件', '重复引用', '未匹配', '缺少副歌', '格式或大小']) {
    assert.ok(errors.some(s => s.includes(reason)));
  }
});
