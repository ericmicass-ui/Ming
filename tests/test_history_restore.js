const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(
  path.join(__dirname, '..', 'frontend', 'public', 'legacy', 'app.js'),
  'utf8'
);

test('restoring a history session returns the user to the practice workbench', () => {
  const start = source.indexOf('function restoreSession(id)');
  const end = source.indexOf('function openMistakes()', start);
  assert.ok(start >= 0 && end > start, 'restoreSession function exists');
  const body = source.slice(start, end);
  assert.match(body, /setActive\(true\)/, 'restored session is made active');
  assert.match(body, /switchScreen\(["']practice["']\)/,
    'restored session switches from history/hub to practice screen');
  assert.ok(body.indexOf('switchScreen("practice")') < body.indexOf('closeModal()'),
    'screen switches before the history modal is closed');
});


test('history restore rejects empty sessions and filters invalid messages', () => {
  const start = source.indexOf('function restoreSession(id)');
  const end = source.indexOf('function openMistakes()', start);
  const body = source.slice(start, end);
  assert.match(body, /restoredHistory\.length/,
    'empty or invalid histories are rejected before restoring');
  assert.match(body, /content\.trim\(\)/,
    'blank messages are excluded from restored conversations');
  assert.match(body, /if\(busy\)/,
    'restoring is blocked while an AI request is in progress');
});

test('history restore clears stale composer and independent tutor context', () => {
  const start = source.indexOf('function restoreSession(id)');
  const end = source.indexOf('function openMistakes()', start);
  const body = source.slice(start, end);
  assert.match(body, /setAnswerValue\(""\)/,
    'composer is cleared through the shared helper');
  const helper = source.slice(source.indexOf('function setAnswerValue('), source.indexOf('function feedbackForVue('));
  assert.match(helper, /el\.value=value/, 'legacy composer state is cleared');
  assert.match(helper, /setAnswer\(value\)/, 'Vue composer state is cleared');
  assert.match(body, /vue\(\)\?\.reset\(/, 'Vue chat window is rebuilt for the restored session');
  assert.match(body, /tutorHistory=\[\]/,
    'knowledge assistant context does not leak from the previous session');
  assert.match(body, /switchScreen\("practice"\)/,
    'restored conversation opens the practice workbench');
});
