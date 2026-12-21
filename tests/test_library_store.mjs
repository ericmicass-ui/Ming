// Unit tests for the Vue data store (frontend/src/stores/library.js) against the real storage layer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { watchEffect, nextTick } from '../frontend/node_modules/vue/index.mjs'

const require = createRequire(import.meta.url)

function memoryStorage() {
  const m = new Map()
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)) }, removeItem: k => m.delete(k), _m: m }
}

// A browser-ish global: window with events, the storage layer bound to memory, and the review maths from utils.js.
const events = []
globalThis.window = globalThis
globalThis.CustomEvent = globalThis.CustomEvent || class { constructor(t, o) { this.type = t; this.detail = o?.detail } }
globalThis.dispatchEvent = e => { events.push(e); return true }
const Utils = require('../static/js/utils.js')
globalThis.SpeakMateUtils = Utils
const Storage = require('../static/js/storage.js')
const ls = memoryStorage()
Storage.init(ls)
globalThis.SpeakMateStorage = Storage

const lib = await import('../frontend/src/stores/library.js')
const sess = (id, extra = {}) => ({ id, topic: 't' + id, updatedAt: id, history: [{ role: 'user', content: 'hi' }], ...extra })
const reset = (stats, sessions) => {
  ls._m.clear()
  if (stats) ls.setItem('speakmate_v2', JSON.stringify(stats))
  if (sessions) ls.setItem('speakmate_sessions', JSON.stringify(sessions))
  events.length = 0
  delete globalThis.SpeakMateLegacy
  Storage.reloadStats()
  return lib.initLibrary()
}

test('initLibrary shares the live stats object, so in-place mutation (legacy style) drives Vue reactivity', async () => {
  const stats = reset({ phrases: [{ en: 'a', zh: '', topic: '', due: 1, step: 0 }] })
  assert.equal(stats, lib.library.stats)
  let seen = -1
  watchEffect(() => { seen = lib.library.stats.phrases.length }, { flush: 'sync' })
  assert.equal(seen, 1)
  // what the practice controller does: mutate through the object it got from init()
  stats.phrases.push({ en: 'b', zh: '', topic: '', due: 1, step: 0 })
  assert.equal(seen, 2)
  // and the storage layer sees the same data, so writeStats(stats) persists it
  assert.ok(Storage.writeStats(stats))
  assert.equal(JSON.parse(ls.getItem('speakmate_v2')).phrases.length, 2)
})

test('reloadStats swaps in the freshly stored stats and keeps the store pointing at them', () => {
  reset({ sessions: 1 })
  ls.setItem('speakmate_v2', JSON.stringify({ sessions: 9, phrases: ['x'] }))
  const next = lib.reloadStats()
  assert.equal(next.sessions, 9)
  assert.equal(lib.library.stats.phrases[0].en, 'x') // string phrase normalized
  assert.equal(lib.library.stats, next)
})

test('importSessions: merges, dedupes by id, reports new count, and refreshes the snapshot', () => {
  reset(null, [sess(1), sess(2)])
  const n = lib.importSessions(JSON.stringify([sess(2, { topic: 'dup' }), sess(3)]))
  assert.equal(n, 1)
  assert.deepEqual(lib.sessions.value.map(x => x.id), [3, 2, 1])
  assert.equal(lib.sessions.value.find(x => x.id === 2).topic, 't2')
})

test('importSessions: rejects non-arrays, unusable records and quota failures without touching data', () => {
  reset(null, [sess(1)])
  const before = ls.getItem('speakmate_sessions')
  assert.throws(() => lib.importSessions('{"a":1}'), /会话数组/)
  assert.throws(() => lib.importSessions('[{"history":"x"},null]'), /没有可导入/)
  assert.throws(() => lib.importSessions('not json'))
  const origSet = ls.setItem
  ls.setItem = () => { throw new Error('quota') }
  assert.throws(() => lib.importSessions(JSON.stringify([sess(5)])), /存储空间不足/)
  ls.setItem = origSet
  assert.equal(ls.getItem('speakmate_sessions'), before)
})

test('removeSession deletes one record and refreshes the snapshot', () => {
  reset(null, [sess(1), sess(2), sess(3)])
  lib.removeSession(2)
  assert.deepEqual(lib.sessions.value.map(x => x.id), [1, 3])
  assert.deepEqual(JSON.parse(ls.getItem('speakmate_sessions')).map(x => x.id), [1, 3])
})

test('duePhrases / gradePhrase: only due phrases are listed and grading reschedules + persists via the controller', () => {
  reset({ phrases: [
    { en: 'due', zh: '到期', topic: '', due: 1, step: 0 },
    { en: 'later', zh: '以后', topic: '', due: Date.now() + 1e9, step: 0 }
  ] })
  let saved = 0
  globalThis.SpeakMateLegacy = { saveStats: () => { saved++ } }
  assert.deepEqual(lib.duePhrases().map(x => x.en), ['due'])
  const item = lib.duePhrases()[0]
  lib.gradePhrase(item, true)
  assert.equal(saved, 1)
  assert.ok(item.due > Date.now(), 'a remembered phrase is scheduled into the future')
  assert.deepEqual(lib.duePhrases(), [])
  lib.gradePhrase('not-an-object', true) // ignored, never throws
  assert.equal(saved, 1)
})

test('gradePhrase falls back to writing stats itself when the controller is not there', () => {
  reset({ phrases: [{ en: 'p', zh: '', topic: '', due: 1, step: 0 }] })
  lib.gradePhrase(lib.duePhrases()[0], false)
  assert.equal(JSON.parse(ls.getItem('speakmate_v2')).phrases[0].en, 'p')
})

test('removePhrase splices by index and persists', () => {
  reset({ phrases: [{ en: 'a', due: 1 }, { en: 'b', due: 1 }, { en: 'c', due: 1 }] })
  globalThis.SpeakMateLegacy = { saveStats: () => Storage.writeStats(lib.library.stats) }
  lib.removePhrase(1)
  assert.deepEqual(lib.library.stats.phrases.map(x => x.en), ['a', 'c'])
  assert.deepEqual(JSON.parse(ls.getItem('speakmate_v2')).phrases.map(x => x.en), ['a', 'c'])
})

test('toast raises the speakmate:toast event the controller listens for', () => {
  events.length = 0
  lib.toast('hello')
  assert.equal(events.at(-1).type, 'speakmate:toast')
  assert.equal(events.at(-1).detail.message, 'hello')
})

test('levelLabel maps known levels and has a neutral fallback', () => {
  assert.equal(lib.levelLabel('intermediate'), 'B1 日常')
  assert.equal(lib.levelLabel('???'), '未记录难度')
})
