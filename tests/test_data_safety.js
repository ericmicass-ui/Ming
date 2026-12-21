const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'public', 'legacy', 'app.js'),
  'utf8'
);

test('session persistence reports local-storage write failures', () => {
  assert.match(source, /const result=S\.writeSessions\(sessions\),saved=result\.saved;/);
  assert.match(source, /练习记录保存失败：/);
  assert.match(source, /S\.saveFailureHint\(\)/, 'the reason comes from the active backend, it is not hard-coded');
  assert.doesNotMatch(source, /浏览器空间可能不足/, 'SQLite is the normal backend: do not blame the browser');
  assert.match(source, /return saved;/);
});

test('full backup import validates shape and limits file size', () => {
  assert.match(source, /备份文件超过 10 MB/);
  assert.match(source, /Array\.isArray\(data\.stats\)/);
  assert.match(source, /!Array\.isArray\(data\.sessions\)/);
  assert.match(source, /备份中没有可恢复的有效练习记录/);
});

test('backup import rolls back previous data if either storage write fails', () => {
  assert.match(source, /const oldStats=S\.raw\(S\.STORAGE_KEY\),oldSessions=S\.raw\(S\.SESSIONS_KEY\)/);
  assert.match(source, /已恢复导入前的数据/);
});

test('AI requests have a bounded timeout and a readable timeout message', () => {
  assert.match(source, /setTimeout\(\(\)=>controller\.abort\(\),150000\)/);
  assert.match(source, /AI 响应时间较长，本次请求已超时/);
});

test('retrying a session summary retains learning memory context', () => {
  const retry = source.slice(source.indexOf('async function retrySummary'), source.indexOf('function renderSessionSummary'));
  assert.match(retry, /learning_memory:learningMemory\(\)/);
});

test('the legacy controller no longer touches localStorage directly', () => {
  assert.doesNotMatch(source, /localStorage/);
  assert.doesNotMatch(source, /\bsafeGet\b|\bsafeSet\b/);
  assert.match(source, /const S=window\.SpeakMateStorage;/);
});

test('legacy scripts are loaded in order utils -> storage -> app by the Vue shell', () => {
  const vue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'App.vue'), 'utf8');
  const u = vue.indexOf('legacy/utils.js'), s = vue.indexOf('legacy/storage.js'), a = vue.indexOf('legacy/app.js');
  assert.ok(u >= 0 && s > u && a > s, 'App.vue: expected utils.js < storage.js < app.js');
});

test('the synced public copy of storage.js matches the Flask static source', () => {
  const a = fs.readFileSync(path.join(__dirname, '..', 'static', 'js', 'storage.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'legacy', 'storage.js'), 'utf8');
  assert.equal(b, a);
});

test('history, favourites and review are Vue views; the legacy controller keeps no copy of them', () => {
  assert.doesNotMatch(source, /function renderDuePhrases/);
  assert.match(source, /function openHistory\(\)\{setNavActive\("navHistory"\);showView\("练习历史","history"\)\}/);
  assert.match(source, /function openLibrary\(\)\{setNavActive\("navFavorites"\);showView\("我的收藏","library"\)\}/);
  assert.match(source, /function openReview\(back\)/);
  assert.match(source, /const lib=window\.SpeakMateLibrary;/);
  assert.match(source, /stats=lib\.reloadStats\(\);lib\.refreshSessions\(\)/, 'backup import must refresh the Vue store');
  assert.match(source, /lib\.refreshSessions\(\);/, 'persisting a session must refresh an open history list');
});

test('the Vue shell registers the view mounter and the data bridge before loading legacy scripts', () => {
  const vue = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'App.vue'), 'utf8');
  const bridge = vue.indexOf('window.SpeakMateLibrary'), mount = vue.indexOf('window.SpeakMateViews'), load = vue.indexOf('legacy/app.js');
  assert.ok(bridge > 0 && mount > 0 && load > bridge && load > mount);
});
