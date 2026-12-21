// Unit tests for the shared localStorage layer (static/js/storage.js).
// The layer is a plain browser IIFE that also works under Node (module.exports),
// so these tests inject an in-memory storage backend instead of a real localStorage.
const test = require('node:test');
const assert = require('node:assert/strict');
const Storage = require('../static/js/storage.js');

function memoryStorage() {
  const m = new Map();
  const storage = {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => m.delete(k)
  };
  storage._map = m;
  return storage
}
function storage() {
  // Each call gets a FRESH module instance (require cache cleared) bound to a new
  // in-memory backend, so tests never leak state into each other.
  const key = require.resolve('../static/js/storage.js');
  delete require.cache[key];
  const Storage = require('../static/js/storage.js');
  const ls = memoryStorage();
  Storage.init(ls);
  return { Storage, ls, key };
}
const emptyStatsShape = stats => {
  assert.equal(stats.sessions, 0);
  assert.equal(stats.turns, 0);
  assert.ok(Array.isArray(stats.phrases));
  assert.ok(Array.isArray(stats.mistakes));
  assert.ok(typeof stats.today === 'object' && stats.today !== null);
};

test('readStats: missing key yields the normalized empty stats shape', () => {
  const { Storage } = storage();
  emptyStatsShape(Storage.readStats());
});

test('readStats: corrupt JSON falls back to empty stats instead of throwing', () => {
  const { Storage, ls } = storage();
  ls.setItem('speakmate_v2', '{broken');
  emptyStatsShape(Storage.readStats());
});

test('readStats: string phrases are normalized to objects, invalid entries dropped', () => {
  const { Storage, ls } = storage();
  ls.setItem('speakmate_v2', JSON.stringify({
    sessions: 3,
    phrases: ['I need a coffee', { en: '', zh: 'x' }, { en: 'Flat white', zh: '平白' }, 42, null]
  }));
  const stats = Storage.readStats();
  assert.equal(stats.sessions, 3);
  assert.deepEqual(stats.phrases.map(p => p.en), ['I need a coffee', 'Flat white']);
  assert.equal(stats.phrases[0].step, 0);
});

test('writeStats: round-trips and reports success; reports false when the backend rejects the write', () => {
  const { key, ls } = storage();
  assert.ok(require(key).writeStats({ sessions: 1, turns: 2, phrases: [], mistakes: [], today: { date: 'd', turns: 1 } }));
  assert.equal(JSON.parse(ls.getItem('speakmate_v2')).sessions, 1);
  // a rejecting backend (quota) must surface as false, not throw
  delete require.cache[key];
  const rejecting = require(key);
  rejecting.init({ setItem: () => { throw new Error('quota') }, getItem: () => null, removeItem: () => {} });
  assert.ok(!rejecting.writeStats({ sessions: 1, turns: 0, phrases: [], mistakes: [], today: {} }));
});

test('readSessionsForWrite: corrupt raw data is copied to the unreadable key exactly once, then returns []', () => {
  const { Storage, ls } = storage();
  ls.setItem('speakmate_sessions', '{broken-json');
  assert.deepEqual(Storage.readSessionsForWrite(), []);
  assert.equal(ls.getItem('speakmate_sessions_unreadable'), '{broken-json');
  ls.setItem('speakmate_sessions', 'still-broken');
  assert.deepEqual(Storage.readSessionsForWrite(), []);
  // the backup must not be overwritten by a second corrupted value
  assert.equal(ls.getItem('speakmate_sessions_unreadable'), '{broken-json');
});

test('readSessionsForWrite: readable list comes back unchanged', () => {
  const { Storage, ls } = storage();
  const items = [{ id: 1, history: [] }, { id: 2, history: [] }];
  ls.setItem('speakmate_sessions', JSON.stringify(items));
  assert.deepEqual(Storage.readSessionsForWrite(), items);
});

test('writeSessions: caps at the session limit and reports truncation', () => {
  const { Storage, ls } = storage();
  const many = Array.from({ length: 120 }, (_, i) => ({ id: i, history: [], updatedAt: 120 - i }));
  const result = Storage.writeSessions(many);
  assert.deepEqual(result, { saved: true, truncated: true, count: 100 });
  assert.deepEqual(JSON.parse(ls.getItem('speakmate_sessions')).map(x => x.id), Array.from({ length: 100 }, (_, i) => i));
});

test('writeSessions: a successful uncapped write reports saved without truncation', () => {
  const { Storage } = storage();
  const result = Storage.writeSessions([{ id: 1, history: [] }]);
  assert.deepEqual(result, { saved: true, truncated: false, count: 1 });
});

test('mergeImportedSessions: dedupes by id, fresh first, sorted by updatedAt desc, capped', () => {
  const { Storage } = storage();
  const current = [
    { id: 1, topic: 'old', updatedAt: 10 },
    { id: 2, topic: 'newer', updatedAt: 30 }
  ];
  const imported = [
    { id: 1, topic: 'imported-overwrite', updatedAt: 5 }, // duplicate id: current wins
    { id: 3, topic: 'fresh', updatedAt: 20 }
  ];
  const merged = Storage.mergeImportedSessions(imported, current);
  assert.deepEqual(merged.map(x => x.id), [2, 3, 1]);
  assert.equal(merged.find(x => x.id === 1).topic, 'old');
});

test('cleanImportedSessions: keeps only records with usable history, capped to the newest 300 messages', () => {
  const { Storage } = storage();
  const parsed = [
    null, 'nope', { history: 'not-a-list' },
    { id: 7, history: Array.from({ length: 400 }, (_, i) => ({ role: 'user', content: 'm' + i })) }
  ];
  const clean = Storage.cleanImportedSessions(parsed);
  assert.equal(clean.length, 1);
  assert.equal(clean[0].id, 7);
  assert.equal(clean[0].history.length, 300);
  assert.equal(clean[0].history[0].content, 'm100');
});

test('cleanImportedStats: keeps only well-shaped phrases and mistakes', () => {
  const { Storage } = storage();
  const cleaned = Storage.cleanImportedStats({
    sessions: 5,
    phrases: ['ok-string', { en: 'x' }, { zh: 'no english' }, 7, null],
    mistakes: [{ type: 't' }, 'drop-me']
  });
  assert.equal(cleaned.sessions, 5);
  assert.deepEqual(cleaned.phrases, ['ok-string', { en: 'x' }]);
  assert.deepEqual(cleaned.mistakes, [{ type: 't' }]);
});

test('theme: get returns null when unset and set round-trips', () => {
  const { Storage } = storage();
  assert.equal(Storage.getTheme(), null);
  assert.ok(Storage.setTheme('dark'));
  assert.equal(Storage.getTheme(), 'dark');
});

test('backup import rollback primitives: raw, rawSet, remove are exposed and behave', () => {
  const { Storage } = storage();
  assert.equal(Storage.raw('speakmate_v2'), null);
  assert.ok(Storage.rawSet('speakmate_v2', '{"sessions":1}'));
  assert.equal(Storage.raw('speakmate_v2'), '{"sessions":1}');
  Storage.remove('speakmate_v2'); // fire-and-forget: failures must not throw
  assert.equal(Storage.raw('speakmate_v2'), null);
  // and reloadStats picks up freshly written stats after a rollback
  assert.equal(Storage.reloadStats().sessions, 0);
});


// ---------------------------------------------------------------------------
// Server (SQLite) backend: load(), migration, write-behind, failure handling.
// A fake server stands in for Flask: it keeps the key/value rows and records every batch.
// ---------------------------------------------------------------------------
function fakeServer(initial = {}, opts = {}) {
  const rows = { ...initial };
  const calls = [];
  const state = { failWrites: opts.failWrites || false, down: opts.down || false };
  const fetch = async (url, init = {}) => {
    if (state.down) throw new TypeError('fetch failed');
    if (url === '/api/storage') return { ok: true, json: async () => ({ items: { ...rows } }) };
    if (url === '/api/storage/batch') {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (state.failWrites) return { ok: false, status: 500, json: async () => ({}) };
      Object.assign(rows, body.set || {});
      (body.remove || []).forEach(k => delete rows[k]);
      return { ok: true, json: async () => ({ ok: true }) };
    }
    throw new Error('unexpected url ' + url);
  };
  return { rows, calls, state, fetch };
}
function freshStorage() {
  const key = require.resolve('../static/js/storage.js');
  delete require.cache[key];
  return require('../static/js/storage.js');
}
const tick = (ms = 5) => new Promise(r => setTimeout(r, ms));

test('load: empty database + empty localStorage starts in server mode and marks itself migrated', async () => {
  const S = freshStorage(), server = fakeServer(), ls = memoryStorage();
  const result = await S.load({ fetch: server.fetch, localStorage: ls });
  assert.equal(result.mode, 'server');
  assert.deepEqual(result.imported, []);
  assert.equal(S.mode(), 'server');
  assert.ok(server.rows[S.MIGRATED_KEY], 'marker written so a later empty DB is not re-imported');
  emptyStatsShape(S.stats());
});

test('load: first run copies existing localStorage data into the database and leaves localStorage intact', async () => {
  const S = freshStorage(), server = fakeServer(), ls = memoryStorage();
  const stats = { sessions: 3, turns: 9, phrases: [], mistakes: [], today: { date: 'x', turns: 0 } };
  ls.setItem('speakmate_v2', JSON.stringify(stats));
  ls.setItem('speakmate_sessions', JSON.stringify([{ id: 1, history: [] }]));
  ls.setItem('speakmate_theme', 'dark');
  const result = await S.load({ fetch: server.fetch, localStorage: ls });
  assert.deepEqual(result.imported.sort(), ['speakmate_sessions', 'speakmate_theme', 'speakmate_v2']);
  assert.equal(JSON.parse(server.rows.speakmate_v2).sessions, 3);
  assert.equal(server.rows.speakmate_theme, 'dark');
  assert.equal(S.stats().sessions, 3, 'the app sees the imported data');
  assert.equal(S.getTheme(), 'dark');
  assert.equal(ls.getItem('speakmate_theme'), 'dark', 'localStorage is kept as a backup');
});

test('load: migration happens once - a later empty database is NOT refilled from localStorage', async () => {
  const S = freshStorage(), ls = memoryStorage();
  ls.setItem('speakmate_theme', 'dark');
  const server = fakeServer({ speakmate_migrated: '2026-01-01T00:00:00Z' });
  const result = await S.load({ fetch: server.fetch, localStorage: ls });
  assert.deepEqual(result.imported, []);
  assert.equal(S.getTheme(), null);
  assert.equal(server.calls.length, 0, 'nothing uploaded');
});

test('load: migration never overwrites rows the database already has', async () => {
  const S = freshStorage(), ls = memoryStorage();
  ls.setItem('speakmate_theme', 'dark');
  ls.setItem('speakmate_v2', JSON.stringify({ sessions: 1 }));
  const server = fakeServer({ speakmate_theme: 'light' });
  const result = await S.load({ fetch: server.fetch, localStorage: ls });
  assert.deepEqual(result.imported, ['speakmate_v2']);
  assert.equal(S.getTheme(), 'light');
});

test('load: unreachable server falls back to localStorage and keeps working', async () => {
  const S = freshStorage(), ls = memoryStorage();
  ls.setItem('speakmate_theme', 'dark');
  const result = await S.load({ fetch: fakeServer({}, { down: true }).fetch, localStorage: ls });
  assert.equal(result.mode, 'local');
  assert.equal(S.getTheme(), 'dark');
  S.setTheme('light');
  assert.equal(ls.getItem('speakmate_theme'), 'light');
});

test('load: a failed migration upload falls back to localStorage instead of half-importing', async () => {
  const S = freshStorage(), ls = memoryStorage();
  ls.setItem('speakmate_v2', JSON.stringify({ sessions: 4 }));
  const result = await S.load({ fetch: fakeServer({}, { failWrites: true }).fetch, localStorage: ls });
  assert.equal(result.mode, 'local');
  assert.equal(S.stats().sessions, 4, 'old data still visible');
});

test('load: a garbage response from the server is treated as unavailable', async () => {
  const S = freshStorage(), ls = memoryStorage();
  const fetch = async () => ({ ok: true, json: async () => ({ items: [1, 2] }) });
  assert.equal((await S.load({ fetch, localStorage: ls })).mode, 'local');
});

test('server mode: reads are synchronous and writes reach the database in the background', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  assert.equal(S.setTheme('dark'), true);
  assert.equal(S.getTheme(), 'dark', 'visible immediately, before the network call');
  assert.equal(S.hasPendingWrites(), true);
  await tick();
  assert.equal(server.rows.speakmate_theme, 'dark');
  assert.equal(S.hasPendingWrites(), false);
});

test('server mode: a burst of writes is coalesced and the newest value wins', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  for (let i = 1; i <= 20; i++) S.rawSet('speakmate_v2', JSON.stringify({ n: i }));
  S.rawSet('speakmate_theme', 'light');
  await tick(20);
  assert.equal(JSON.parse(server.rows.speakmate_v2).n, 20);
  assert.equal(server.calls.length, 1, 'one batch, not 21 requests');
  assert.deepEqual(Object.keys(server.calls[0].set).sort(), ['speakmate_theme', 'speakmate_v2']);
});

test('server mode: removing a key deletes the row', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x', speakmate_theme: 'dark' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  S.remove('speakmate_theme');
  assert.equal(S.getTheme(), null);
  await tick();
  assert.equal('speakmate_theme' in server.rows, false);
});

test('server mode: writeSessions keeps the 100-record cap and persists the capped list', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  const list = Array.from({ length: 105 }, (_, i) => ({ id: i, history: [] }));
  const result = S.writeSessions(list);
  assert.deepEqual([result.saved, result.truncated, result.count], [true, true, 100]);
  await tick();
  assert.equal(JSON.parse(server.rows.speakmate_sessions).length, 100);
});

test('server mode: an oversize value is refused synchronously so callers can roll back', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  S.limits.maxValueBytes = 50;
  assert.equal(S.rawSet('speakmate_sessions', 'x'.repeat(51)), false);
  assert.equal(S.raw('speakmate_sessions'), null, 'refused write leaves no trace in memory');
  await tick();
  assert.equal(server.calls.length, 0);
});

test('server mode: a failing database keeps data in memory, warns once, retries, and recovers', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  let errors = 0, recovered = 0;
  await S.load({ fetch: server.fetch, localStorage: memoryStorage(), retryMs: 15, onError: () => errors++, onRecovered: () => recovered++ });
  server.state.failWrites = true;
  S.setTheme('dark');
  await tick(60);
  assert.equal(errors, 1, 'user is warned once, not on every retry');
  assert.equal(S.getTheme(), 'dark', 'data still readable from memory');
  assert.equal(S.hasPendingWrites(), true);
  assert.ok(server.calls.length >= 2, 'it keeps retrying');
  server.state.failWrites = false;
  await tick(60);
  assert.equal(server.rows.speakmate_theme, 'dark');
  assert.equal(S.hasPendingWrites(), false);
  assert.equal(recovered, 1);
});

test('server mode: a write made while a failed one is retrying is not lost or reordered', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage(), retryMs: 15, onError: () => {} });
  server.state.failWrites = true;
  S.setTheme('dark');
  await tick(20);
  S.setTheme('light');
  server.state.failWrites = false;
  await tick(60);
  assert.equal(server.rows.speakmate_theme, 'light');
});

test('server mode: corrupt history is still copied aside before the next save', async () => {
  const S = freshStorage(), server = fakeServer({ speakmate_migrated: 'x', speakmate_sessions: '{broken' });
  await S.load({ fetch: server.fetch, localStorage: memoryStorage() });
  assert.deepEqual(S.readSavedSessions(), []);
  assert.deepEqual(S.readSessionsForWrite(), []);
  await tick();
  assert.equal(server.rows.speakmate_sessions_unreadable, '{broken');
});
