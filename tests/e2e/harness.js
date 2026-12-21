// Shared jsdom harness: real Flask + fake DeepSeek + real Vue bundle + legacy controller.
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const ROOT = path.join(__dirname, '..', '..')
const { JSDOM } = require(path.join(ROOT, 'frontend', 'node_modules', 'jsdom'))

const sleep = ms => new Promise(r => setTimeout(r, ms))
let failed = 0
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failed++ }
async function waitFor(fn, label, timeout = 6000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) { try { if (fn()) return true } catch {} await sleep(40) }
  console.log('  (timeout waiting for: ' + label + ')')
  return false
}

// Pick a Python that can actually run the app: explicit override first, then the project
// virtualenv (created by start_windows.bat / start.sh), then whatever is on PATH.
// On Windows a bare "python3" may be the Microsoft Store stub, which never starts the server.
function resolvePython() {
  if (process.env.PYTHON) return process.env.PYTHON
  const venv = process.platform === 'win32'
    ? path.join(ROOT, '.venv', 'Scripts', 'python.exe')
    : path.join(ROOT, '.venv', 'bin', 'python')
  if (fs.existsSync(venv)) return venv
  return process.platform === 'win32' ? 'python' : 'python3'
}

// jsdom and Node each have their own AbortSignal class. Node's built-in fetch (undici)
// rejects a signal created inside jsdom with "Expected signal to be an instance of
// AbortSignal", so translate foreign signals (and the abort event they fire) into a real
// Node AbortSignal before calling fetch.
function nodeAbortSignal(value) {
  if (value && !(value instanceof AbortSignal) &&
      typeof value.aborted === 'boolean' && typeof value.addEventListener === 'function') {
    const controller = new AbortController()
    if (value.aborted) controller.abort(value.reason)
    else value.addEventListener('abort', () => controller.abort(value.reason), { once: true })
    return controller.signal
  }
  return value
}

// fetch() bound to a jsdom window: relative URLs resolve against the page,
// foreign AbortSignals are translated.
function windowFetch(w) {
  return (u, o) => {
    const init = o && o.signal && !(o.signal instanceof AbortSignal) ? { ...o, signal: nodeAbortSignal(o.signal) } : o
    return fetch(new URL(u, w.location.href), init)
  }
}

// Shared server lifecycle: real Flask + fake DeepSeek on the given ports.
// Returns the spawned processes plus a ready() that resolves once /api/health answers.
function spawnServers({ mockPort, appPort, mockEnv = {} }) {
  const py = resolvePython()
  // Every run gets its own throw-away SQLite file so tests never touch real learner data.
  const dbPath = path.join(os.tmpdir(), `speakmate-e2e-${process.pid}-${appPort}-${Date.now()}.db`)
  const procs = [
    spawn(py, [path.join(__dirname, 'mock_deepseek.py'), String(mockPort)], { stdio: 'inherit', env: { ...process.env, ...mockEnv } }),
    spawn(py, [path.join(__dirname, 'run_flask.py'), String(appPort)], {
      stdio: 'ignore',
      env: { ...process.env, DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_BASE_URL: `http://127.0.0.1:${mockPort}`, DEEPSEEK_MODEL: 'mock', SPEAKMATE_DB: dbPath }
    })
  ]
  const ready = async () => {
    for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://127.0.0.1:${appPort}/api/health`)).ok) return true } catch {} await sleep(200) }
    return false
  }
  const cleanup = () => {
    procs.forEach(p => p.kill())
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(dbPath + suffix) } catch {} }
  }
  process.on('exit', cleanup)
  return { procs, ready, cleanup, dbPath, appPort }
}

// What the database really holds (the source of truth), read over HTTP like the app does.
async function dbRows(appPort) {
  return (await (await fetch(`http://127.0.0.1:${appPort}/api/storage`)).json()).items
}
// Forget everything in the database (and the "already migrated" marker) so the next page load
// migrates its localStorage seed again. Used when one server serves several independent browser contexts.
async function resetDb(appPort) {
  const keys = Object.keys(await dbRows(appPort))
  if (keys.length) await fetch(`http://127.0.0.1:${appPort}/api/storage/batch`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ remove: keys })
  })
}

// Pass `servers` (from spawnServers) to open another browser window on servers that are already running.
async function boot({ mockPort, appPort, mockEnv = {}, seed = {}, servers = null }) {
  const own = !servers
  const { ready, cleanup: stopServers } = servers || spawnServers({ mockPort, appPort, mockEnv })
  await ready()
  const bundle = fs.readFileSync(path.join(ROOT, '.e2e-bundle/app.iife.js'), 'utf8')
  const errors = []
  const dom = await JSDOM.fromURL(`http://127.0.0.1:${appPort}/`, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true,
    beforeParse(w) {
      w.fetch = windowFetch(w)
      w.confirm = () => true
      w.HTMLElement.prototype.scrollTo = function () {}
      w.addEventListener('error', e => errors.push(String(e.message || e.error)))
      const origErr = w.console.error
      w.console.error = (...a) => { errors.push(a.map(String).join(' ')); origErr.apply(w.console, a) }
      for (const [k, v] of Object.entries(seed)) w.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)) // strings are written raw
    }
  })
  const w = dom.window
  w.eval(bundle)
  await waitFor(() => w.SpeakMateStart && w.SpeakMateLegacy, 'legacy controller loaded')
  const cleanup = () => { try { w.close() } catch {} if (own) stopServers() }
  return { w, d: w.document, $: id => w.document.getElementById(id), $$: sel => [...w.document.querySelectorAll(sel)], errors, cleanup }
}
module.exports = { boot, spawnServers, dbRows, resetDb, sleep, waitFor, ok, failures: () => failed }
