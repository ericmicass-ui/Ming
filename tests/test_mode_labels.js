// F2 static checks: the "interview" practice mode must be called 面试练习 everywhere the person can read it,
// because the backend really runs an Australian employer/recruiter interview (app.py MODES["interview"]).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel, out); else out.push(rel);
  }
  return out;
}

test('the mode dropdown labels match what each mode really does', () => {
  const vue = read('frontend/src/components/practice/PracticeConfig.vue');
  const options = Object.fromEntries([...vue.matchAll(/<option value="(guided|immersion|interview)">([^<]*)<\/option>/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(options, { guided: '中文辅助', immersion: '英文沉浸', interview: '面试练习' });
});

test('the backend interview mode really is an employer/recruiter interview (so the label stays truthful)', () => {
  const app = read('app.py');
  const line = app.split('\n').find(l => /^\s*"interview":/.test(l));
  assert.ok(line, 'MODES["interview"] exists');
  assert.match(line, /interview/i);
  assert.match(line, /employer|recruiter/i);
  assert.match(read('prompts.py'), /interview_review/, 'and its review is the interview review');
});

test('README describes the interview mode as 面试练习, not 角色扮演', () => {
  const readme = read('README.md');
  const modeLine = readme.split('\n').find(l => l.includes('中文辅助'));
  assert.ok(modeLine, 'README lists the practice modes');
  assert.match(modeLine, /面试练习/);
  assert.doesNotMatch(modeLine, /角色扮演/);
});

test('no user-visible source labels the interview mode 角色扮演', () => {
  const files = [...walk('frontend/src'), ...walk('static/js'), 'README.md'].filter(f => /\.(vue|js|md)$/.test(f));
  for (const file of files) {
    const text = read(file);
    assert.doesNotMatch(text, /value="interview">角色扮演/, file);
    assert.doesNotMatch(text, /角色扮演模式/, file);
    assert.doesNotMatch(text, /interview[^\n]{0,40}角色扮演|角色扮演[^\n]{0,40}interview/i, file);
  }
});

test('the interview review section keeps its own interview wording', () => {
  assert.match(read('static/js/app.js'), /面试表现/);
});
