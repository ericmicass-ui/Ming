import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const root = new URL('../', import.meta.url)
const read = path => readFile(new URL(path, root), 'utf8')

test('knowledge tutor quick actions reference the latest actual roleplay lines', async () => {
  const view = await read('frontend/src/components/MainWorkspace.vue')
  const controller = await read('static/js/app.js')
  assert.match(view, /id="tutorExplainLatest"/)
  assert.match(view, /id="tutorImproveLatest"/)
  assert.doesNotMatch(view, /data-question=/, 'fixed sample questions should not remain')
  assert.match(controller, /function latestTutorLine\(role\)/)
  assert.match(controller, /history\]\s*\.reverse\(\)\.find/)
  assert.match(controller, /askTutorAboutLatest\("explain"\)/)
  assert.match(controller, /askTutorAboutLatest\("improve"\)/)
  assert.match(controller, /refreshTutorQuickActions\(\)/)
})

test('knowledge tutor keeps its own multi-turn context and does not take over roleplay', async () => {
  const controller = await read('static/js/app.js')
  const backend = await read('app.py')
  assert.match(controller, /tutor_history:tutorHistory\.slice\(-10\)/)
  assert.match(controller, /tutorHistory\.push\(\{role:"user",content:q\},\{role:"assistant",content:data\.answer\}\)/)
  assert.match(backend, /resolve follow-up questions using the immediately preceding tutor exchange/)
  assert.match(backend, /Do not continue or take over the roleplay/)
})

test('failed identical tutor retry reuses the original learner bubble', async () => {
  const controller = await read('static/js/app.js')
  assert.match(controller, /lastFailedTutor&&lastFailedTutor\.question===q/)
  assert.match(controller, /userRow=lastFailedTutor\.row/)
  assert.match(controller, /userRow\.classList\.add\("failed"\)/)
})
