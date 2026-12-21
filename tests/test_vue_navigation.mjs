import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const sidebar = await readFile(new URL('../frontend/src/components/AppSidebar.vue', import.meta.url), 'utf8')
const legacy = await readFile(new URL('../static/js/app.js', import.meta.url), 'utf8')
const legacyPublic = await readFile(new URL('../frontend/public/legacy/app.js', import.meta.url), 'utf8')

test('Vue sidebar exposes all five primary destinations', () => {
  for (const view of ['hub', 'history', 'favorites', 'stats', 'settings']) {
    assert.ok(sidebar.includes(`'${view}'`), `missing Vue navigation destination: ${view}`)
  }
})

test('Vue navigation calls the compatibility bridge rather than duplicating legacy handlers', () => {
  for (const method of ['switchScreen', 'openHistory', 'openLibrary', 'openStats', 'openSettings']) {
    assert.ok(legacy.includes(method), `missing bridge method: ${method}`)
  }
  assert.ok(!legacy.includes('$("navHistory").onclick='), 'legacy must not overwrite Vue history click handler')
  assert.ok(!legacy.includes('$("navFavorites").onclick='), 'legacy must not overwrite Vue favorites click handler')
  assert.equal(legacyPublic, legacy, 'Vite public legacy copy must stay synchronized with Flask static script')
})

test('legacy screen changes synchronize Vue active navigation state', () => {
  assert.ok(legacy.includes('speakmate:navigate'))
  assert.ok(sidebar.includes("window.addEventListener('speakmate:navigate', syncNavigation)"))
  assert.ok(sidebar.includes('aria-current=\"activeNav === item.id ?'))
})


test('Vue practice config preserves legacy difficulty selector compatibility', async () => {
  const config = await readFile(new URL('../frontend/src/components/practice/PracticeConfig.vue', import.meta.url), 'utf8')
  assert.ok(config.includes('id="levels"'), 'legacy difficulty listener requires #levels')
  assert.ok(config.includes(':data-value="item.value"'), 'legacy difficulty listener requires data-value buttons')
})

test('Vue practice launcher and legacy controller share one start bridge', async () => {
  const store = await readFile(new URL('../frontend/src/stores/practice.js', import.meta.url), 'utf8')
  assert.ok(store.includes('window.SpeakMateStart(config)'), 'Vue must call the legacy start bridge')
  assert.ok(legacy.includes('window.SpeakMateStart = config =>'), 'legacy must expose the start bridge')
  assert.ok(legacy.includes('async function start(externalConfig=null)'), 'legacy start must accept Vue configuration')
  assert.ok(!legacy.includes('$("startBtn").onclick='), 'the start button belongs to Vue; legacy must not bind a second handler')
  assert.ok(!legacy.includes('getElementById("app")'), 'the Flask fallback page is retired; legacy must not branch on it')
  assert.ok(!legacy.includes('onclick=start;'), 'the click event must never be passed to start() as externalConfig')
})


test('Vue practice home provides the legacy setup error target', async () => {
  const home = await readFile(new URL('../frontend/src/components/practice/PracticeHome.vue', import.meta.url), 'utf8')
  assert.ok(home.includes('id="setupError"'), 'legacy start controller writes startup/API errors into #setupError')
  assert.match(legacy, /function showError\(id,msg\)\{[^}]*const el=\$\(id\);if\(!el\)/, 'missing error containers must not crash the whole practice flow')
  assert.equal(legacyPublic, legacy, 'legacy scripts must remain synchronized')
})


test('legacy controller mirrors chat state into the Vue workbench', () => {
  for (const call of ['vue()?.reset(', 'vue()?.append(', 'vue()?.setFeedback(', 'vue()?.setBusy(', 'vue()?.setActive(', 'vue()?.setError(']) {
    assert.ok(legacy.includes(call), `legacy controller never calls ${call} — the Vue chat window would stay empty`)
  }
  assert.ok(legacy.includes('function setAnswerValue('), 'composer changes (hint, clear, send) must reach the Vue textarea')
  assert.equal(legacyPublic, legacy, 'legacy scripts must remain synchronized')
})
