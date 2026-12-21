const test = require('node:test');
const assert = require('node:assert/strict');
const { phrasesToCsv, nextReview } = require('../static/js/utils.js');

test('CSV contains BOM, real line breaks and escaped quotes', () => {
  const csv = phrasesToCsv([{ en: 'I said "hello"', zh: '你好', topic: 'cafe', addedAt: 0 }]);
  assert.ok(csv.startsWith('\ufeff'));
  assert.ok(csv.includes('\r\n'));
  assert.ok(csv.includes('"I said ""hello"""'));
});

test('review ladder: remembered phrases go 3 -> 7 -> 14 -> 30 days and stay capped', () => {
  const day = 86400000;
  let r = nextReview(0, true, 0); assert.deepEqual(r, { step: 1, due: 3 * day });
  r = nextReview(r.step, true, 0); assert.equal(r.due, 7 * day);
  r = nextReview(r.step, true, 0); assert.equal(r.due, 14 * day);
  r = nextReview(r.step, true, 0); assert.equal(r.due, 30 * day);
  r = nextReview(r.step, true, 0); assert.equal(r.due, 30 * day);
});
test('review ladder: forgotten phrase resets to tomorrow', () => {
  assert.deepEqual(nextReview(3, false, 0), { step: 0, due: 86400000 });
});
