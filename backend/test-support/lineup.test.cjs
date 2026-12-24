// Run only against an initialized disposable local database. Fixture rows remain
// for debugging. A fresh suffix makes multiple runs independent.
require('dotenv/config');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm, readFile } = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const ExcelJS = require('exceljs');

test('isolated HTTP + MySQL request, review, lineup and download lifecycle', async t => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.notEqual(process.env.PUSH_LIVE_ENABLED, 'true');
  assert.equal(process.env.DB_HOST, '127.0.0.1');
  assert.match(process.env.DB_DATABASE || '', /^rd_open_(?:test|qa)(?:_\w+)?$/);
  assert.ok(process.env.BOOTSTRAP_PASSWORD);
  const folder = await mkdtemp(join(tmpdir(), 'rd-open-test-'));
  process.env.CATALOG_MEDIA_DIR = folder;
  const { createApplication } = require('../dist/main');
  const app = await createApplication();
  t.after(async () => {
    await app.close();
    await rm(folder, { recursive: true, force: true });
  });
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/open/v2';
  const suffix = randomBytes(5).toString('hex');
  const password = randomBytes(16).toString('hex');
  async function request(token, path, method = 'GET', body, extra = {}) {
    const headers = { ...extra };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(base + path, { method, headers, body });
  }
  const api = token => async (path, method, body, expect) => {
    const result = await request(token, path, method, body);
    const response = await result.json();
    assert.equal(result.status, expect ?? (method === 'POST' ? 201 : 200),
      `${method || 'GET'} ${path} returned ${result.status}: ${response.message}`);
    if (!expect || expect < 400) assert.equal(response.code, 0);
    return response.data;
  };
  const login = async (username, pass = password) =>
    (await api()('/identity/login', 'POST', { username, password: pass })).token;
  await t.test('the built-in API index matches every mounted HTTP operation', async () => {
    const source = await readFile(join(__dirname, '../../admin-web/src/pages/api-docs/index.tsx'), 'utf8');
    const documented = [...source.matchAll(/method: '([A-Z]+)', path: '([^']+)'/g)].map(([, verb, path]) => verb + ' ' + path);
    const prefix = '/open/v2';
    const endpoints = app.getHttpAdapter().getInstance().router.stack
      .flatMap(({ route }) => route ? Object.keys(route.methods).map(method => {
        assert.ok(route.path.startsWith(prefix + '/'));
        return method.toUpperCase() + ' ' + route.path.slice(prefix.length);
      }) : []);
    assert.ok(endpoints.length > 0);
    assert.deepEqual(documented.sort(), endpoints.sort());
  });
  const adminToken = await login('admin', process.env.BOOTSTRAP_PASSWORD);
  const admin = api(adminToken);
  async function owner(label) {
    const name = label + suffix;
    await admin('/admin/users', 'POST', { role: 2, username: name, password, organizer_name: name });
    return api(await login(name));
  }
  await t.test('revocation is per login, and changing a password retires other sessions', async () => {
    const name = 'local' + suffix;
    const user = await api()('/identity/register', 'POST', { username: name, password });
    const here = api(user.token);
    const there = api(await login(name));
    const current = api(await login(name));
    await here('/identity/logout', 'POST');
    await here('/identity/profile', 'GET', undefined, 401);
    await there('/identity/profile');
    const next = randomBytes(20).toString('hex');
    await current('/identity/profile', 'PATCH', { password: next }, 400);
    await current('/identity/profile', 'PATCH', { password: next, currentPassword: password });
    await current('/identity/profile');
    await there('/identity/profile', 'GET', undefined, 401);
    await api()('/identity/login', 'POST', { username: name, password }, 401);
    await login(name, next);
  });
  const ownerA = await owner('north');
  const ownerB = await owner('south');
  const register = async username => (await api()('/identity/register', 'POST', { username, password })).token;
  const token = await register('fan' + suffix);
  const fan = api(token);
  const another = api(await register('guest' + suffix));
  const event = { name: '公开测试场 ' + suffix, location: 'A', event_date: '2033-04-02 12:00:00' };
  const created = await ownerA('/admin/sessions', 'POST', event);
  const eventId = created.id;
  const otherId = (await ownerB('/admin/sessions', 'POST', event)).id;
  const desk = '/desk/events/' + eventId;
  await t.test('selection defaults, owner checks and strict partial updates are enforced on the server', async () => {
    const root = '/admin/sessions/' + eventId;
    const stored = await ownerA(root, 'PUT', { name: event.name, organizer_id: 1 });
    assert.equal(stored.organizer_id, created.organizer_id);
    assert.equal(stored.roadshow_slot_minutes, 5);
    await ownerB(root, 'PUT', { name: 'foreign' }, 404);
    await admin(root, 'PUT', { organizer_id: (await fan('/identity/profile')).id }, 400);
    for (const data of [{ id: otherId }, { is_cancelled: true }, { roadshow_selection_enabled: 'false' },
      { roadshow_slot_minutes: 0 }, { roadshow_halftime_delay_minutes: -1 }, { event_date: '2030-02-30 12:00:00' },
      { registration_start: '2030-03-01 12:00:00', registration_end: '2030-01-01 12:00:00' }]) {
      await ownerA(root, 'PUT', data, 400);
    }
    const enable = { ...event, roadshow_selection_enabled: true, roadshow_selection_open_at: '2033-04-01 10:00:00' };
    await ownerA('/admin/sessions', 'POST', enable, 400);
    const extra = await ownerA('/admin/sessions', 'POST', { ...enable, roadshow_slot_minutes: 6, roadshow_halftime_delay_minutes: 0 });
    assert.equal(extra.roadshow_halftime_delay_minutes, 0);
    await ownerA('/admin/sessions/' + extra.id, 'DELETE');
  });
  const getRows = async () => (await ownerA(desk + '/lineup')).rows;
  const title = '曙光 ' + suffix;
  const artist = 'Zero ' + suffix;
  await t.test('client signals have a server-derived account, fixed values and no arbitrary payload', async () => {
    await admin('/admin/system-logs/clear-filtered', 'DELETE', {}, 400);
    await admin('/admin/system-logs?page_size=5000', 'GET', undefined, 400);
    const data = { area: 'catalog', result: 'ok' };
    await api()('/signals', 'POST', data, 401);
    await fan('/signals', 'POST', { ...data, auth_user_id: 1 }, 400);
    await fan('/signals', 'POST', { ...data, context_payload: { arbitrary: true } }, 400);
    await fan('/signals', 'POST', { ...data, area: 'unrelated' }, 400);
    const { eventId } = await fan('/signals', 'POST', data);
    const query = '/admin/client-events?keyword=' + eventId;
    await fan(query, 'GET', undefined, 403);
    const records = await admin(query);
    assert.equal(records.total, 1);
    assert.equal(records.list[0].auth_user_id, (await fan('/identity/profile')).id);
    assert.equal(records.list[0].platform, 'web');
    await admin('/admin/client-events/batch', 'DELETE', { ids: [records.list[0].id] });
    assert.equal((await admin(query)).total, 0);
  });
  const draft = { title, artist, topic: '云间 ' + suffix, styles: ['home', 'other'], aliases: ['Sun' + suffix],
    extras: [{ name: '过场', caption: '走位后开始' }] };
  const track = await admin('/studio/tracks', 'POST', draft);
  const path = '/studio/tracks/' + track.id;
  await t.test('private namespaces, anonymous and cross-owner access fail closed', async () => {
    assert.equal((await fetch((await app.getUrl()) + '/api/v1/songs')).status, 404);
    await api()('/catalog/tracks', 'GET', undefined, 401);
    await fan('/studio/tracks', 'POST', draft, 403);
    const appearance = await api()('/appearance');
    await ownerA('/studio/appearance', 'PUT', { theme: 'ocean' }, 403);
    await admin('/studio/appearance', 'PUT', { theme: 'unknown' }, 400);
    for (let i = 0; i < 2; i++) {
      await admin('/studio/appearance', 'PUT', appearance);
      assert.deepEqual(await api()('/appearance'), appearance);
    }
    await ownerA('/studio/tracks', 'GET', undefined, 403);
    await ownerB(desk + '/lineup', 'GET', undefined, 404);
    await ownerB(desk + '/workbook', 'GET', undefined, 404);
    await fan(desk + '/lineup', 'GET', undefined, 403);
    await admin('/studio/tracks', 'POST', { ...draft, id: 42 }, 400);
    await admin('/studio/tracks', 'POST', draft, 409);
    await fan('/catalog/tracks?view=archive', 'GET', undefined, 400);
    assert.equal(created.roadshow_slot_minutes, 5);
    assert.equal(created.roadshow_halftime_delay_minutes, 60);
    await ownerA('/admin/sessions', 'POST', { ...event, roadshow_selection_enabled: true }, 400);
  });
  await t.test('bulk preview, atomic import, grouped aliases and pagination', async () => {
    const rows = [{ title: '星海 ' + suffix, artist, topic: draft.topic, styles: ['kpop'] }];
    const preview = await admin('/studio/tracks/import', 'POST', { rows });
    assert.equal(preview.preview[0].duplicate, false);
    await admin('/studio/tracks/import', 'POST', { rows: [...rows, ...rows], confirm: preview.stamp }, 409);
    assert.equal((await admin('/studio/tracks/import', 'POST', { rows, confirm: preview.stamp })).added, 1);
    await admin('/studio/tracks/import', 'POST', { rows, confirm: preview.stamp }, 409);
    const shared = { trackVersion: track.version, version: 0, scope: 'topic', aliases: ['cloud-' + suffix] };
    await admin(path + '/terms', 'PUT', shared);
    await admin(path + '/terms', 'PUT', shared, 409);
    await admin(path + '/terms', 'PUT', { ...shared, scope: 'artist', aliases: ['组合' + suffix] });
    const result = await fan('/catalog/tracks?order=style&page_size=1&q=Ｃｌｏｕｄ' + suffix);
    assert.equal(result.total, 2);
    assert.equal(result.list.length, 1);
    assert.equal((await fan('/catalog/tracks?q=组合' + suffix)).total, 2);
    assert.equal((await fan('/catalog/tracks?style=other&q=Sun' + suffix)).total, 1);
    assert.equal((await fan('/catalog/tracks?style=home&q=cloud' + suffix)).total, 1);
    assert.equal((await fan('/catalog/tracks?style=unclassified&q=cloud' + suffix)).total, 0);
  });
  await t.test('a filled XLSX is read-only until confirmed, with ordered IDs and a separate per-clip upload', async () => {
    const url = '/studio/tracks/sheet';
    await ownerA(url, 'GET', undefined, 403);
    const result = await request(adminToken, url + '?kind=blank');
    assert.equal(result.status, 200);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(await result.arrayBuffer()));
    const sheet = book.worksheets[0];
    const label = '表单' + suffix;
    sheet.addRow([label + 'B', artist, 'KPOP,其他', '', '', '', 'short.mp3']);
    sheet.addRow([label + 'A', artist, '宅舞']);
    const parse = async (status = 201) => {
      const form = new FormData();
      form.append('file', new Blob([await book.xlsx.writeBuffer()]), 'sheet.xlsx');
      return admin(url, 'POST', form, status);
    };
    const parsed = await parse();
    const rows = parsed.rows.map(item => item.track);
    assert.deepEqual(rows[0].styles, ['kpop', 'other']);
    assert.equal(parsed.rows[0].hook, 'short.mp3');
    sheet.getCell('B2').value = { formula: '1+1' };
    await parse(400);
    const { stamp } = await admin('/studio/tracks/import', 'POST', { rows });
    const find = () => fan('/catalog/tracks?q=' + label);
    assert.equal((await find()).total, 0);
    await admin('/studio/tracks/import', 'POST', { rows: rows.slice().reverse(), confirm: stamp }, 409);
    assert.equal((await find()).total, 0);
    const saved = await admin('/studio/tracks/import', 'POST', { rows, confirm: stamp });
    assert.equal(saved.added, 2);
    const tracks = (await find()).list;
    for (const [i, item] of saved.tracks.entries()) {
      assert.equal(tracks.find(track => track.id === item.id).title, rows[i].title);
      assert.equal(item.version, 1);
    }
    const audio = '/studio/tracks/' + saved.tracks[0].id + '/audio/hook';
    const body = new FormData();
    body.append('version', String(saved.tracks[0].version));
    body.append('file', new Blob(['not an audio file']), 'short.mp3');
    await admin(audio, 'PUT', body, 400);
    assert.ok((await find()).list.every(t => t.version === 1 && t.clips.every(c => !c.preview)));
  });
  const find = async () => (await fan('/catalog/tracks?q=Sun' + suffix)).list[0];
  const custom = (await find()).clips.find(clip => clip.name === '过场');
  await t.test('range reads require an active local track and never disclose the storage handle', async () => {
    const body = new FormData();
    body.append('version', String(track.version));
    // A format-marker fixture only. No actual recording or audio content.
    body.append('file', new Blob([Buffer.from('ID3-test-marker')]), 'fixture.mp3');
    const uploaded = await admin(path + '/audio/' + custom.key, 'PUT', body);
    track.version = uploaded.version;
    const audioPath = `/catalog/tracks/${track.id}/audio/${custom.key}`;
    assert.equal((await request(null, audioPath)).status, 401);
    const chunk = await request(token, audioPath, 'GET', undefined, { Range: 'bytes=0-2' });
    assert.equal(chunk.status, 206);
    assert.equal(await chunk.text(), 'ID3');
    assert.equal(chunk.headers.get('content-range'), 'bytes 0-2/15');
    assert.equal((await request(token, audioPath, 'GET', undefined, { Range: 'bytes=200-' })).status, 416);
    assert.doesNotMatch(JSON.stringify(await find()), /asset|fixture|private-catalog|\.mp3/);
  });
  const entry = { trackId: track.id, version: track.version, clip: custom.key, reference: '=1+1', note: '  保留原文  ' };
  const manual = { manual: { title: '手填曲 ' + suffix, style: 'home' }, clip: 'instruction', instruction: '第一段', reference: '分 P 2' };
  const submit = (client, entries, status) => client('/requests', 'POST', { eventId, entries }, status);
  await t.test('strict entry validation, version enforcement and per-form duplication', async () => {
    for (const invalid of [
      [], [entry, entry], [{ ...entry, full_file_path: 'unexpected' }], [{ ...entry, clip: 'missing' }],
      [entry, { manual: { title: title.toUpperCase(), artist, style: 'kpop' }, clip: 'hook' }],
      [manual, manual], [{ ...manual, manual: { title, style: 'kpop' } }],
      [{ ...manual, instruction: ' ' }], [{ ...entry, version: '1' }],
    ]) await submit(fan, invalid, 400);
    await submit(fan, [{ ...entry, version: 10000 }], 409);
  });
  await t.test('a cancelled event blocks both new requests and staff decisions', async () => {
    await ownerA('/admin/sessions/' + eventId + '/cancel', 'PUT');
    await submit(fan, [entry], 409);
    await ownerA(desk + '/lineup/unknown', 'PATCH', { token: 'old', choice: 'hook' }, 409);
    await ownerA('/admin/sessions/' + eventId + '/restore', 'PUT');
  });
  const [first, retry] = await Promise.all([submit(fan, [entry, manual]), submit(fan, [entry, manual])]);
  assert.equal(first.id, retry.id);
  const second = await submit(another, [{ ...entry, clip: 'hook' }]);
  const foreign = await fan('/requests', 'POST', { eventId: otherId, entries: [entry] });
  const approve = ids => ({ ids, status: 'approved' });
  await t.test('ownership and atomic mixed-owner review', async () => {
    await another('/requests/' + first.id, 'GET', undefined, 404);
    await ownerB('/desk/requests/' + first.id, 'GET', undefined, 404);
    await ownerA('/desk/reviews', 'POST', approve([first.id, foreign.id]), 404);
    assert.equal((await fan('/requests/' + first.id)).status, 'pending');
    assert.equal((await getRows()).length, 0);
    await ownerA('/desk/reviews', 'POST', approve([first.id]));
    const auto = await getRows();
    assert.equal(auto.length, 2);
    assert.ok(auto.every(row => row.state === 'automatic'));
    const details = await ownerA('/desk/requests/' + first.id);
    const classify = (line, category, status) => ownerA(`/desk/requests/${first.id}/entries/${line}`, 'PATCH', { category }, status);
    await classify(details.songs[0].id, 'other', 400);
    await classify(details.songs[1].id, 'other', 200);
    const manualLine = (await fan('/requests/' + first.id)).songs[1];
    assert.equal(manualLine.original_category, 'home');
    assert.equal(manualLine.category, 'other');
    assert.equal((await ownerA('/desk/requests?session_id=' + eventId)).total, 2);
    assert.equal((await ownerB('/desk/summary?session_id=' + eventId)).total_submissions, 0);
    await ownerA('/desk/reviews', 'POST', approve([second.id]));
  });
  async function workbook(kind) {
    const res = await request(adminToken, desk + '/workbook?kind=' + kind);
    assert.equal(res.status, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
    return wb;
  }
  await t.test('conflicts excluded from play sheet, stale writes rejected, no duplicate playback', async () => {
    const row = (await getRows()).find(row => row.trackId);
    assert.equal(row.state, 'pending');
    assert.equal(row.count, 2);
    const pending = await workbook('home');
    assert.equal(pending.getWorksheet('待播清单').rowCount, 1);
    assert.equal(pending.getWorksheet('待确认').rowCount, 2);
    const detail = pending.getWorksheet('逐条投稿');
    assert.equal(detail.getCell('I2').value, '=1+1');
    assert.equal(detail.getCell('J2').value, entry.note);
    assert.equal(detail.getCell('I2').type, ExcelJS.ValueType.String);
    const url = desk + '/lineup/' + row.group;
    const body = { token: row.token, choice: custom.key };
    await ownerB(url, 'PATCH', body, 404);
    await ownerA(url, 'PATCH', { ...body, choice: 'missing' }, 409);
    const results = await Promise.allSettled([ownerA(url, 'PATCH', body), ownerA(url, 'PATCH', body)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.match(results.find(r => r.status === 'rejected').reason.message, /409/);
    assert.equal((await workbook('all')).getWorksheet('待播清单').rowCount, 3);
    assert.equal((await workbook('standard')).getWorksheet('待播清单').rowCount, 2);
    const confirmed = (await getRows()).find(row => row.trackId);
    assert.equal(confirmed.state, 'confirmed');
    assert.equal(confirmed.selected.name, '过场');
  });
  await t.test('archiving invalidates a decision without changing history, retries or other events', async () => {
    const edited = { ...draft, extras: [{ ...draft.extras[0], key: custom.key, retired: true }], version: track.version };
    const saved = await admin(path, 'PUT', edited);
    await admin(path, 'PUT', edited, 409);
    assert.equal((await getRows()).find(row => row.trackId).state, 'pending');
    assert.equal((await fan('/requests/' + first.id)).songs[0].clip.caption, '走位后开始');
    assert.equal((await submit(fan, [entry, manual])).id, first.id);
    assert.equal((await find()).clips.some(c => c.key === custom.key), false);
    assert.equal((await request(token, `/catalog/tracks/${track.id}/audio/${custom.key}`)).status, 404);
    await admin(path + '/visibility', 'PATCH', { archived: true, version: saved.version });
    assert.equal(await find(), undefined);
    assert.equal((await getRows()).find(row => row.trackId).options.length, 0);
    await ownerA('/desk/requests', 'DELETE', { ids: [first.id, second.id] });
    assert.equal((await getRows()).length, 0);
    assert.equal((await fan('/requests/' + foreign.id)).status, 'pending');
  });
});
