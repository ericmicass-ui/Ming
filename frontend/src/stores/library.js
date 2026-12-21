import { reactive, shallowRef } from 'vue'

// The learner's data as seen by the Vue shell.
//  - stats is deep-reactive and shares identity with the live object inside SpeakMateStorage, so code that
//    still mutates it in place (the practice controller) drives Vue views without any sync step.
//  - sessions is a cheap snapshot of the saved history, replaced wholesale by refreshSessions().
// Persistence always goes through window.SpeakMateStorage; this module never touches localStorage.
const storage = () => window.SpeakMateStorage
const legacy = () => window.SpeakMateLegacy

export const SESSION_LIMIT = 100
export const LEVELS = { beginner: 'A2 入门', intermediate: 'B1 日常', advanced: 'B2 进阶' }
export const levelLabel = level => LEVELS[level] || '未记录难度'

export const library = reactive({ stats: null })
export const sessions = shallowRef([])

export function initLibrary() {
  library.stats = storage().stats()
  refreshSessions()
  return library.stats
}

export function reloadStats() {
  library.stats = storage().reloadStats()
  return library.stats
}

export function refreshSessions() {
  sessions.value = storage().readSavedSessions()
}

export function toast(message) {
  window.dispatchEvent(new CustomEvent('speakmate:toast', { detail: { message } }))
}

export function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// ---- practice history ----

/** Merge an exported session list into the saved history. Returns how many records were new. */
export function importSessions(text) {
  const S = storage()
  const parsed = JSON.parse(text)
  if (!Array.isArray(parsed)) throw Error('文件格式应为会话数组')
  const clean = S.cleanImportedSessions(parsed)
  if (!clean.length) throw Error('没有可导入的有效练习记录')
  const current = S.readSavedSessions()
  const ids = new Set(current.map(x => x && x.id))
  const fresh = clean.filter(x => !ids.has(x.id))
  if (!S.writeSessions(S.mergeImportedSessions(clean, current)).saved) throw Error(S.saveFailureHint())
  refreshSessions()
  return fresh.length
}

export function removeSession(id) {
  const S = storage()
  S.writeSessions(S.readSavedSessions().filter(x => x && x.id !== id))
  refreshSessions()
}

// ---- favourite phrases / spaced review ----

export const normPhrase = p =>
  typeof p === 'string' ? { en: p, zh: '', topic: '', addedAt: Date.now(), due: Date.now(), step: 0 } : p

export const isDue = phrase => (normPhrase(phrase).due || 0) <= Date.now()

export function duePhrases() {
  const list = Array.isArray(library.stats?.phrases) ? library.stats.phrases : []
  return list.filter(x => x && typeof x === 'object' && isDue(x))
}

// The practice controller owns saveStats() (it also refreshes the sidebar numbers), so persist through it.
function persistStats() {
  const save = legacy()?.saveStats
  if (save) save()
  else storage().writeStats(library.stats)
}

export function gradePhrase(phrase, remembered) {
  if (!phrase || typeof phrase !== 'object') return
  const next = window.SpeakMateUtils.nextReview(phrase.step, remembered, Date.now())
  phrase.step = next.step
  phrase.due = next.due
  persistStats()
}

export function removePhrase(index) {
  library.stats.phrases.splice(index, 1)
  persistStats()
}
