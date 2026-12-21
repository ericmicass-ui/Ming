// F3 tests: the browser must measure stored values in UTF-8 BYTES exactly like the database does,
// and must tell permanent save failures (HTTP 400/413/422...) apart from temporary ones (network, 5xx).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MIB = 1024 * 1024;
const root = path.join(__dirname, '..');

function freshStorage({ withoutTextEncoder = false } = {}) {
  const key = require.resolve('../static/js/storage.js');
  delete require.cache[key];
  const saved = globalThis.TextEncoder;
  if (withoutTextEncoder) globalThis.TextEncoder = undefined;
  try { return require('../static/js/storage.js'); } finally { globalThis.TextEncoder = saved; }
}

function memoryStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: k => m.delete(k) };
}

/**
 * Fake /api/storage(/batch). `behaviour(body)` decides each write: return
 *   undefined          -> accepted
 *   { status: 413 }    -> HTTP error
 *   { throws: true }   -> network failure
 */
function fakeServer(initial = {}, behaviour = () => undefined) {
  const rows = { ...initial };
  const calls = [];
  const state = { behaviour };
  const fetch = async (url, init = {}) => {
    if (url === '/api/storage') return { ok: true, json: async () => ({ items: { ...rows } }) };
    if (url === '/api/storage/batch') {
      const body = JSON.parse(init.body);
      calls.push(body);
      const verdict = state.behaviour(body);
      if (verdict && verdict.throws) throw new TypeError('fetch failed');
      if (verdict && verdict.status) return { ok: false, status: verdict.status, json: async () => ({ error: 'x' }) };
      Object.assign(rows, body.set || {});
      (body.remove || []).forEach(k => delete rows[k]);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected url ' + url);
  };
  return { rows, calls, state, fetch };
}

const sleep = (ms = 5) => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await sleep(5); }
  return !!fn();
}

async function serverMode(server, extra = {}) {
  const S = freshStorage();
  const events = { errors: [], recovered: 0 };
  await S.load({
    fetch: server.fetch, localStorage: memoryStorage(), retryMs: 15,
    onError: e => events.errors.push(e), onRecovered: () => { events.recovered++; }, ...extra
  });
  return { S, events };
}
const MARKED = { speakmate_migrated: 'x' };

// ---------------------------------------------------------------- byte accounting

test('utf8ByteLength counts UTF-8 bytes: ASCII 1, Chinese 3, emoji 4', () => {
  const S = freshStorage();
  assert.equal(S.utf8ByteLength(''), 0);
  assert.equal(S.utf8ByteLength('abc'), 3);
  assert.equal(S.utf8ByteLength('é'), 2);
  assert.equal(S.utf8ByteLength('中'), 3);
  assert.equal(S.utf8ByteLength('你好，世界'), 15);
  assert.equal(S.utf8ByteLength('😀'), 4);
  assert.equal(S.utf8ByteLength('a中😀'), 8);
  assert.equal(S.utf8ByteLength('\ud800'), 3, 'lone surrogate encodes as U+FFFD like TextEncoder');
});

test('the manual fallback (no TextEncoder, e.g. old WebView/jsdom) gives the same sizes as TextEncoder', () => {
  const withEncoder = freshStorage();
  const manual = freshStorage({ withoutTextEncoder: true });
  const samples = ['', 'plain ascii', '中文混合 English 😀 mix', '\ud800', 'a\ud83d', '\udc00x', '😀😀😀', '\u0000\u007f\u0080\u07ff\u0800\uffff'];
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pool = ['a', 'Z', '0', ' ', 'é', 'ß', '中', '文', '！', '😀', '𠮷', '\ud83d', '\ude00'];
  for (let i = 0; i < 300; i++) {
    let s = '';
    for (let n = Math.floor(rnd() * 40); n > 0; n--) s += pool[Math.floor(rnd() * pool.length)];
    samples.push(s);
  }
  for (const s of samples) assert.equal(manual.utf8ByteLength(s), withEncoder.utf8ByteLength(s), JSON.stringify(s));
});

test('frontend and backend share ONE per-value limit: 30 MiB of UTF-8 bytes', () => {
  const S = freshStorage();
  const py = fs.readFileSync(path.join(root, 'db.py'), 'utf8');
  const m = py.match(/^MAX_VALUE_BYTES\s*=\s*(\d+)\s*\*\s*1024\s*\*\s*1024\s*$/m);
  assert.ok(m, 'db.py must define MAX_VALUE_BYTES as N * 1024 * 1024');
  assert.equal(S.limits.maxValueBytes, Number(m[1]) * MIB);
  assert.equal(S.limits.maxValueBytes, 30 * MIB);
  assert.equal('maxValueChars' in S.limits, false, 'the old character-based limit must be gone');
});

for (const [label, build] of [
  ['ASCII', n => 'x'.repeat(n)],
  ['Chinese (3 bytes/char)', n => '中'.repeat(n / 3)]
]) {
  test(`real 30 MiB limit, ${label}: exactly 30 MiB is accepted and saved`, async () => {
    const server = fakeServer(MARKED);
    const { S } = await serverMode(server);
    const value = build(30 * MIB);
    assert.equal(S.utf8ByteLength(value), 30 * MIB);
    assert.equal(S.rawSet('speakmate_sessions', value), true);
    assert.equal(await S.whenSaved(), true);
    assert.equal(server.rows.speakmate_sessions.length, value.length);
  });
}

test('real 30 MiB limit, ASCII: one byte over is refused synchronously and leaves no trace', async () => {
  const server = fakeServer(MARKED);
  const { S } = await serverMode(server);
  assert.equal(S.rawSet('speakmate_sessions', 'x'.repeat(30 * MIB + 1)), false);
  assert.equal(S.raw('speakmate_sessions'), null);
  await sleep(30);
  assert.equal(server.calls.length, 0, 'nothing was sent');
});

test('real 30 MiB limit, Chinese: fewer than 20 Mi CHARACTERS but over 30 MiB BYTES is refused (the F3 regression)', async () => {
  const server = fakeServer(MARKED);
  const { S } = await serverMode(server);
  const value = '中'.repeat(10 * MIB + 1); // 10.0 Mi characters (< the old 20 Mi char limit) = 30 MiB + 3 bytes
  assert.ok(value.length < 20 * MIB);
  assert.equal(S.rawSet('speakmate_sessions', value), false, 'the backend would answer 400, so the browser must refuse first');
  assert.equal(S.raw('speakmate_sessions'), null);
  await sleep(30);
  assert.equal(server.calls.length, 0);
});

test('ASCII between the old 20 Mi character limit and 30 MiB is now accepted, like the database', async () => {
  const server = fakeServer(MARKED);
  const { S } = await serverMode(server);
  assert.equal(S.rawSet('speakmate_sessions', 'x'.repeat(25 * MIB)), true);
  assert.equal(await S.whenSaved(), true);
});

test('size limit also works through the manual byte counter', async () => {
  const S = freshStorage({ withoutTextEncoder: true });
  const server = fakeServer(MARKED);
  await S.load({ fetch: server.fetch, localStorage: memoryStorage(), retryMs: 15, onError: () => {} });
  S.limits.maxValueBytes = 9;
  assert.equal(S.rawSet('speakmate_theme', '中中中'), true, '9 bytes');
  assert.equal(S.rawSet('speakmate_theme', '中中中a'), false, '10 bytes');
  assert.equal(S.rawSet('speakmate_theme', '😀😀a'), true, '4+4+1 = 9 bytes');
  assert.equal(S.rawSet('speakmate_theme', '😀😀ab'), false, '4+4+1+1 = 10 bytes');
});

// ---------------------------------------------------------------- status classification

test('isPermanentStatus: client errors are permanent, timeouts / rate limits / 5xx are not', () => {
  const S = freshStorage();
  for (const s of [400, 401, 403, 404, 405, 409, 410, 413, 415, 422]) assert.equal(S.isPermanentStatus(s), true, String(s));
  for (const s of [408, 425, 429, 500, 502, 503, 504, 0, 200, 301, undefined, null, 'x']) assert.equal(S.isPermanentStatus(s), false, String(s));
});

// ---------------------------------------------------------------- permanent errors

for (const status of [400, 413, 422]) {
  test(`HTTP ${status}: no endless retry, data kept in memory, user told, whenSaved() reports the failure`, async () => {
    const server = fakeServer(MARKED, () => ({ status }));
    const { S, events } = await serverMode(server);
    S.setTheme('dark');
    assert.equal(await S.whenSaved(), false, 'whenSaved must not claim success');
    const callsAfterFailure = server.calls.length;
    assert.equal(callsAfterFailure, 1, 'exactly one attempt');
    await sleep(120); // several retry intervals (15 ms) would have passed
    assert.equal(server.calls.length, callsAfterFailure, 'no timer keeps retrying');
    assert.equal(S.getTheme(), 'dark', 'value is still in memory, not dropped');
    assert.equal(S.hasPendingWrites(), true, 'still counts as unsaved (unload / close guards stay armed)');
    assert.deepEqual(S.saveState(), { saving: false, failed: ['speakmate_theme'] });
    assert.equal(events.errors.length, 1);
    assert.equal(events.errors[0].permanent, true);
    assert.equal(events.errors[0].status, status);
    assert.deepEqual(events.errors[0].keys, ['speakmate_theme']);
    assert.equal(events.recovered, 0);
    assert.equal('speakmate_theme' in server.rows, false, 'and the database really does not have it');
  });
}

test('a whenSaved() waiter registered BEFORE the permanent failure is released with false, not left hanging', async () => {
  const server = fakeServer(MARKED, () => ({ status: 413 }));
  const { S } = await serverMode(server);
  S.setTheme('dark');
  assert.equal(S.hasPendingWrites(), true);
  assert.equal(await S.whenSaved(), false);
});

test('a refused key does not block healthy keys: the batch is split and only the culprit stays failed', async () => {
  const server = fakeServer(MARKED, body => ('speakmate_sessions' in (body.set || {}) ? { status: 413 } : undefined));
  const { S, events } = await serverMode(server);
  S.rawSet('speakmate_sessions', '[1]');
  S.setTheme('dark');
  assert.equal(await S.whenSaved(), false);
  assert.equal(server.rows.speakmate_theme, 'dark', 'the innocent key was saved');
  assert.equal('speakmate_sessions' in server.rows, false);
  assert.deepEqual(S.saveState().failed, ['speakmate_sessions']);
  assert.equal(S.raw('speakmate_sessions'), '[1]', 'refused value still held in memory');
  assert.equal(events.errors.length, 1);
  assert.deepEqual(events.errors[0].keys, ['speakmate_sessions']);
  const settled = server.calls.length;
  await sleep(100);
  assert.equal(server.calls.length, settled, 'no further attempts');
  // later writes of other keys still work while one key is stuck
  S.setTheme('light');
  assert.equal(await S.whenSaved(), false, 'still false: sessions is not saved');
  assert.equal(server.rows.speakmate_theme, 'light');
});

test('after the cause is fixed, retryFailedWrites() saves the kept value and reports success', async () => {
  let fixed = false;
  const server = fakeServer(MARKED, () => (fixed ? undefined : { status: 422 }));
  const { S, events } = await serverMode(server);
  S.setTheme('dark');
  assert.equal(await S.whenSaved(), false);
  fixed = true;
  assert.equal(await S.retryFailedWrites(), true);
  assert.equal(server.rows.speakmate_theme, 'dark');
  assert.equal(S.hasPendingWrites(), false);
  assert.deepEqual(S.saveState(), { saving: false, failed: [] });
  assert.equal(events.recovered, 1, 'the user is told it is saved now');
  assert.equal(await S.whenSaved(), true);
});

test('retryFailedWrites() while the server still refuses fails again once and stops', async () => {
  const server = fakeServer(MARKED, () => ({ status: 400 }));
  const { S, events } = await serverMode(server);
  S.setTheme('dark');
  await S.whenSaved();
  assert.equal(await S.retryFailedWrites(), false);
  assert.equal(server.calls.length, 2);
  await sleep(80);
  assert.equal(server.calls.length, 2);
  assert.equal(events.errors.length, 2, 'an explicit retry that fails is reported again');
  assert.equal(S.getTheme(), 'dark');
});

test('writing a new value to a refused key sends it again (no manual retry needed)', async () => {
  let accept = false;
  const server = fakeServer(MARKED, () => (accept ? undefined : { status: 413 }));
  const { S } = await serverMode(server);
  S.rawSet('speakmate_sessions', 'big');
  assert.equal(await S.whenSaved(), false);
  accept = true;
  S.rawSet('speakmate_sessions', 'small');
  assert.equal(await S.whenSaved(), true);
  assert.equal(server.rows.speakmate_sessions, 'small');
  assert.deepEqual(S.saveState().failed, []);
});

test('a newer write made while the refused one was in flight is not marked as failed', async () => {
  let release;
  const gate = new Promise(r => { release = r; });
  const server = fakeServer(MARKED);
  const realFetch = server.fetch;
  let first = true;
  server.fetch = async (url, init) => {
    if (url === '/api/storage/batch' && first) { first = false; await gate; return { ok: false, status: 413, json: async () => ({}) }; }
    return realFetch(url, init);
  };
  const { S } = await serverMode(server);
  S.setTheme('dark');          // request 1 goes out and waits at the gate
  await sleep(10);
  S.setTheme('light');         // newer value written meanwhile
  release();
  assert.equal(await S.whenSaved(), true);
  assert.equal(server.rows.speakmate_theme, 'light');
  assert.deepEqual(S.saveState().failed, []);
});

test('removing a refused key clears its failure', async () => {
  const server = fakeServer({ ...MARKED, speakmate_theme: 'dark' }, body => ((body.set || {}).speakmate_theme === 'bad' ? { status: 400 } : undefined));
  const { S } = await serverMode(server);
  S.rawSet('speakmate_theme', 'bad');
  assert.equal(await S.whenSaved(), false);
  S.remove('speakmate_theme');
  assert.equal(await S.whenSaved(), true);
  assert.equal('speakmate_theme' in server.rows, false);
});

// ---------------------------------------------------------------- temporary errors keep retrying

for (const status of [500, 502, 503, 504, 408, 429]) {
  test(`HTTP ${status}: still retried automatically, then saved when the server recovers`, async () => {
    let down = true;
    const server = fakeServer(MARKED, () => (down ? { status } : undefined));
    const { S, events } = await serverMode(server);
    S.setTheme('dark');
    assert.ok(await waitFor(() => server.calls.length >= 3), 'keeps retrying');
    assert.equal(events.errors.length, 1, 'warned once per outage');
    assert.equal(events.errors[0].permanent, false);
    assert.equal(S.hasPendingWrites(), true);
    assert.deepEqual(S.saveState(), { saving: true, failed: [] });
    down = false;
    assert.equal(await S.whenSaved(), true, 'the waiter is released with true once saved');
    assert.equal(server.rows.speakmate_theme, 'dark');
    assert.equal(S.hasPendingWrites(), false);
    assert.equal(events.recovered, 1);
  });
}

test('network failure (fetch rejects): still retried automatically and recovers', async () => {
  let down = true;
  const server = fakeServer(MARKED, () => (down ? { throws: true } : undefined));
  const { S, events } = await serverMode(server);
  S.setTheme('dark');
  assert.ok(await waitFor(() => server.calls.length >= 3));
  assert.equal(S.saveState().saving, true);
  assert.equal(events.errors[0].permanent, false);
  down = false;
  assert.equal(await S.whenSaved(), true);
  assert.equal(server.rows.speakmate_theme, 'dark');
  assert.equal(events.recovered, 1);
});

test('a temporary outage followed by a permanent refusal: data is neither dropped nor retried forever', async () => {
  let mode = 'down';
  const server = fakeServer(MARKED, () => (mode === 'down' ? { status: 503 } : { status: 413 }));
  const { S, events } = await serverMode(server);
  S.setTheme('dark');
  assert.ok(await waitFor(() => server.calls.length >= 2));
  mode = 'refuse';
  assert.equal(await S.whenSaved(), false);
  const n = server.calls.length;
  await sleep(100);
  assert.equal(server.calls.length, n);
  assert.equal(S.getTheme(), 'dark');
  assert.equal(events.errors.at(-1).permanent, true, 'the person is told the retries cannot help any more');
});

// ---------------------------------------------------------------- the two copies of the legacy scripts

test('frontend/public/legacy/*.js is an exact copy of static/js/*.js (run `npm run build` / sync-legacy to refresh)', () => {
  for (const file of ['utils.js', 'storage.js', 'app.js']) {
    const source = fs.readFileSync(path.join(root, 'static', 'js', file));
    const copy = fs.readFileSync(path.join(root, 'frontend', 'public', 'legacy', file));
    assert.ok(source.equals(copy), `${file} differs between static/js and frontend/public/legacy`);
  }
});

// ---------------------------------------------------------------- wording follows the active backend

test('saveFailureHint blames the local database in server mode and the browser only in fallback mode', async () => {
  const S = freshStorage();
  await S.load({ fetch: fakeServer(MARKED).fetch, localStorage: memoryStorage(), onError: () => {} });
  assert.equal(S.mode(), 'server');
  assert.match(S.saveFailureHint(), /本地数据库/);
  assert.doesNotMatch(S.saveFailureHint(), /浏览器/);

  const L = freshStorage();
  await L.load({ fetch: async () => { throw new TypeError('down'); }, localStorage: memoryStorage() });
  assert.equal(L.mode(), 'local');
  assert.match(L.saveFailureHint(), /浏览器存储空间不足/);
});

test('no user-facing text still claims the browser ran out of space while SQLite is in use', () => {
  const files = ['static/js/app.js', 'frontend/src/stores/library.js', 'frontend/src/App.vue', 'frontend/src/components/chat/ChatWindow.vue'];
  for (const file of files) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /浏览器空间可能不足|浏览器存储不可用|本地存储空间不足/, file);
  }
});
