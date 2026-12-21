// Guard: SpeakMate has no voice features (read-aloud, voice input, read-back scoring).
// They were removed on purpose (poor TTS quality, microphone not usable in the desktop window).
// If one of these patterns shows up again, this test fails so it is a conscious decision.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FORBIDDEN = [
  /speechSynthesis/i, /SpeechSynthesisUtterance/, /SpeechRecognition/i, /getUserMedia/,
  /voiceBtn|voiceLanguage|speechRate|autoRead|auto-read|voice-language|rate-select/,
  /runReadAloud|checkReadAloud|speakText|setupVoice|startVoice|alignWords|readback/i,
  /朗读|语音|跟读|识别匹配|麦克风/, /🎙|🔊/,
];

function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, name.name);
    if (name.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const SOURCES = [
  ...walk(path.join(ROOT, 'frontend', 'src')),
  ...walk(path.join(ROOT, 'static', 'js')),
  path.join(ROOT, 'static', 'css', 'style.css'),
  path.join(ROOT, 'frontend', 'index.html'),
  path.join(ROOT, 'app.py'), path.join(ROOT, 'prompts.py'), path.join(ROOT, 'desktop.py'),
].filter((f) => fs.existsSync(f));

test('source files contain no voice feature code or UI text', () => {
  const hits = [];
  for (const file of SOURCES) {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      for (const re of FORBIDDEN) if (re.test(line)) hits.push(`${path.relative(ROOT, file)}:${i + 1} matches ${re}`);
    });
  }
  assert.deepStrictEqual(hits, [], 'voice code is back:\n' + hits.join('\n'));
});

test('utils no longer exports the read-back helpers', () => {
  const utils = require('../static/js/utils.js');
  assert.strictEqual(utils.alignWords, undefined);
  assert.strictEqual(utils.tokenize, undefined);
  for (const keep of ['phrasesToCsv', 'nextReview']) assert.strictEqual(typeof utils[keep], 'function', keep + ' must stay');
});
