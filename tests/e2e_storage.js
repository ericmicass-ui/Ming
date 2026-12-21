// End-to-end checks for the storage paths that go through SpeakMateStorage:
// theme persistence, history import / delete, full-backup import (valid, invalid, quota failure + rollback).
// jsdom has no File.text(), so file inputs are fed a minimal { size, text() } stand-in.
// Usage: cd frontend && npm run test:e2e:storage
const { boot, spawnServers, dbRows, sleep, waitFor, ok, failures } = require('./e2e/harness')

const session = (id, extra = {}) => ({
  id, topic: '日常生活', level: 'intermediate', mode: 'guided', turns: 1, updatedAt: id,
  history: [{ role: 'assistant', content: 'Hi, what can I get you?' }, { role: 'user', content: 'I want coffee' }, { role: 'assistant', content: 'Sure.' }],
  turnDetails: [], phrases: [], summary: null, ...extra
})
const stats = () => ({
  sessions: 2, turns: 4, mistakes: [], today: { date: new Date().toLocaleDateString(), turns: 0 },
  phrases: [{ en: 'No worries', zh: '没关系', topic: '日常生活', addedAt: 2, due: 2, step: 0 }]
})
const btn = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(text))
const feed = (w, input, text) => {
  Object.defineProperty(input, 'files', { configurable: true, value: [{ size: text.length, text: async () => text }] })
  input.dispatchEvent(new w.Event('change'))
}
const toastText = d => d.getElementById('toast').textContent
const raw = (w, key) => w.SpeakMateStorage.raw(key)
const stored = (w, key) => { const t = raw(w, key); return t === null ? null : JSON.parse(t) }
const sleepToast = () => sleep(60)

async function suiteMain() {
  console.log('\n## S1. 主题 / 历史导入 / 删除 / 完整备份导入')
  const { w, d, $, $$, errors, cleanup } = await boot({
    mockPort: 8811, appPort: 5111,
    seed: { speakmate_theme: 'dark', speakmate_sessions: [session(1000), session(2000)], speakmate_v2: stats() }
  })
  try {
    ok(d.documentElement.dataset.theme === 'dark' && $('themeBtn').textContent === '☀', 'S1.1 启动时应用已保存的深色主题')
    $('themeBtn').click()
    ok(raw(w, 'speakmate_theme') === 'light' && d.documentElement.dataset.theme === 'light', 'S1.2 切换主题后写入存储')

    // --- history import: one duplicate id, one new, junk entries ---
    $('navHistory').click()
    ok(await waitFor(() => $$('.history-card').length === 2, 'history'), 'S1.3 历史列表显示 2 条')
    const histInput = $('modalBody').querySelector('input[type=file]')
    ok(!!histInput, 'S1.4 历史页存在导入文件输入')
    feed(w, histInput, JSON.stringify([session(2000, { topic: 'dup-should-lose' }), session(3000), null, { history: 'x' }, 'str']))
    ok(await waitFor(() => toastText(d).includes('已导入 1 条新记录'), 'import toast'), 'S1.5 导入提示“已导入 1 条新记录”（重复 id 不计入）')
    ok(JSON.stringify(stored(w, 'speakmate_sessions').map(x => x.id)) === '[3000,2000,1000]', 'S1.6 合并后按时间倒序且去重')
    ok(stored(w, 'speakmate_sessions').find(x => x.id === 2000).topic === '日常生活', 'S1.7 重复 id 以当前记录为准')

    // --- delete the newest record ---
    ok(await waitFor(() => $$('.history-card').length === 3, 'refreshed'), 'S1.8 导入后列表刷新为 3 条')
    btn($$('.history-card')[0], '删除').click()
    ok(JSON.stringify(stored(w, 'speakmate_sessions').map(x => x.id)) === '[2000,1000]', 'S1.9 删除后仅移除目标记录')

    // --- a file that is not a session array must not touch the data ---
    const before = raw(w, 'speakmate_sessions')
    feed(w, $('modalBody').querySelector('input[type=file]'), JSON.stringify({ not: 'an array' }))
    ok(await waitFor(() => toastText(d).includes('导入失败'), 'bad import toast'), 'S1.10 非数组文件导入失败并提示')
    ok(raw(w, 'speakmate_sessions') === before, 'S1.11 失败导入不改动历史数据')
    $('modalCloseBottom').click()

    // --- full backup import: invalid file first ---
    $('navSettings').click()
    const backupInput = $('modalBody').querySelector('input[type=file]')
    ok(!!backupInput, 'S1.12 设置页存在备份导入输入')
    const beforeStats = raw(w, 'speakmate_v2')
    feed(w, backupInput, JSON.stringify({ stats: {}, sessions: 'nope' }))
    ok(await waitFor(() => toastText(d).includes('这不是 SpeakMate 完整备份文件'), 'invalid backup'), 'S1.13 非备份文件被拒绝')
    ok(raw(w, 'speakmate_v2') === beforeStats, 'S1.14 被拒绝的备份不改动统计')
    await sleep(2100) // let the previous toast expire

    // --- valid backup with junk to be cleaned ---
    feed(w, backupInput, JSON.stringify({
      version: 1,
      stats: { sessions: 7, turns: 9, phrases: ['hello', { en: 'ok', zh: '好' }, { zh: 'no-en' }, 5], mistakes: [{ type: 't' }, 'drop'] },
      sessions: [session(5000), { history: [] }, null], theme: 'dark'
    }))
    ok(await waitFor(() => toastText(d).includes('备份数据已导入'), 'backup ok'), 'S1.15 完整备份导入成功')
    const st = stored(w, 'speakmate_v2')
    ok(st.sessions === 7 && st.phrases.length === 2 && st.mistakes.length === 1, 'S1.16 统计被清洗后写入（坏短语/坏错题已剔除）')
    ok(JSON.stringify(stored(w, 'speakmate_sessions').map(x => x.id)) === '[5000]', 'S1.17 备份会话替换本地历史，空会话被剔除')
    ok($('statSessions').textContent === '7', 'S1.18 侧栏统计立即刷新为导入的数值')
    ok(raw(w, 'speakmate_theme') === 'dark' && d.documentElement.dataset.theme === 'dark', 'S1.19 备份中的主题被应用并保存')
    ok(errors.length === 0, 'S1.20 控制台无报错' + (errors.length ? '：' + errors.slice(0, 3).join(' | ') : ''))
  } finally { cleanup() }
}

async function suiteQuota() {
  console.log('\n## S2. 存储写入被拒绝：备份导入必须回滚')
  const { w, d, $, errors, cleanup } = await boot({
    mockPort: 8812, appPort: 5112,
    seed: { speakmate_sessions: [session(1000), session(2000)], speakmate_v2: stats() }
  })
  try {
    const oldStats = raw(w, 'speakmate_v2'), oldSessions = raw(w, 'speakmate_sessions')
    // Allow what is stored now but refuse anything bigger, so the import's history write is rejected.
    w.SpeakMateStorage.limits.maxValueBytes = Math.max(w.SpeakMateStorage.utf8ByteLength(oldStats), w.SpeakMateStorage.utf8ByteLength(oldSessions)) + 100
    $('navSettings').click()
    feed(w, $('modalBody').querySelector('input[type=file]'), JSON.stringify({
      stats: { sessions: 99, turns: 99, phrases: [], mistakes: [] },
      sessions: [session(7000, { history: [{ role: 'assistant', content: 'x'.repeat(5000) }, { role: 'user', content: 'y' }] })]
    }))
    ok(await waitFor(() => toastText(d).includes('已恢复导入前的数据'), 'rollback toast'), 'S2.1 写入历史被拒绝时提示“已恢复导入前的数据”')
    ok(raw(w, 'speakmate_v2') === oldStats, 'S2.2 统计已回滚到导入前')
    ok(raw(w, 'speakmate_sessions') === oldSessions, 'S2.3 历史保持导入前原样')
    ok($('statSessions').textContent !== '99', 'S2.4 界面没有显示未成功写入的数值')
    await w.SpeakMateStorage.whenSaved()
    const rows = await dbRows(5112)
    ok(rows.speakmate_sessions === oldSessions && rows.speakmate_v2 === oldStats, 'S2.5 数据库里也是导入前的数据')
    ok(errors.length === 0, 'S2.6 控制台无报错' + (errors.length ? '：' + errors.slice(0, 3).join(' | ') : ''))
  } finally { cleanup() }
}

async function suiteDatabase() {
  console.log('\n## S3. SQLite：首次迁移、跨窗口持久化、写入失败与恢复')
  const servers = spawnServers({ mockPort: 8813, appPort: 5113 })
  try {
    // --- first run: localStorage data is copied into the database ---
    const A = await boot({ mockPort: 8813, appPort: 5113, servers,
      seed: { speakmate_theme: 'dark', speakmate_sessions: [session(1000), session(2000)], speakmate_v2: stats() } })
    let rows = await dbRows(5113)
    ok(JSON.parse(rows.speakmate_sessions).length === 2 && JSON.parse(rows.speakmate_v2).phrases.length === 1 && rows.speakmate_theme === 'dark',
      'S3.1 首次启动把 localStorage 的历史/统计/主题导入数据库')
    ok(!!rows.speakmate_migrated, 'S3.2 写入“已迁移”标记')
    ok(A.w.SpeakMateStorage.mode() === 'server', 'S3.3 应用运行在数据库模式')
    ok(A.w.localStorage.getItem('speakmate_theme') === 'dark' && JSON.parse(A.w.localStorage.getItem('speakmate_sessions')).length === 2,
      'S3.4 原 localStorage 数据保留为备份')
    ok(await waitFor(() => toastText(A.d).includes('旧数据导入数据库'), 'migration toast'), 'S3.5 提示已导入旧数据')

    // --- a change in the UI reaches the database ---
    A.$('themeBtn').click()
    await A.w.SpeakMateStorage.whenSaved()
    ok((await dbRows(5113)).speakmate_theme === 'light', 'S3.6 切换主题后数据库已更新')
    A.$('navHistory').click()
    ok(await waitFor(() => A.$$('.history-card').length === 2, 'history'), 'S3.7 历史页显示 2 条')
    btn(A.$$('.history-card')[0], '删除').click()
    await A.w.SpeakMateStorage.whenSaved()
    ok(JSON.parse((await dbRows(5113)).speakmate_sessions).length === 1, 'S3.8 删除记录后数据库只剩 1 条')
    A.cleanup()

    // --- a brand-new browser profile (empty localStorage) on the same server sees the same data ---
    const B = await boot({ mockPort: 8813, appPort: 5113, servers, seed: {} })
    ok(B.d.documentElement.dataset.theme === 'light', 'S3.9 新浏览器环境读到数据库里的主题')
    B.$('navHistory').click()
    ok(await waitFor(() => B.$$('.history-card').length === 1, 'history B'), 'S3.10 新浏览器环境看到数据库里的 1 条历史（数据不再绑定在某个浏览器上）')
    ok(!toastText(B.d).includes('旧数据导入数据库'), 'S3.11 已迁移后不再重复导入')
    ok(B.errors.length === 0, 'S3.12 控制台无报错' + (B.errors.length ? '：' + B.errors.slice(0, 3).join(' | ') : ''))
    B.cleanup()

    // --- database write fails: data stays on screen, the user is warned once, and it saves once the server is back ---
    const C = await boot({ mockPort: 8813, appPort: 5113, servers, seed: {} })
    const realFetch = C.w.fetch
    let blocked = true
    C.w.fetch = (u, o) => (blocked && String(u).includes('/api/storage/batch'))
      ? Promise.resolve({ ok: false, status: 500, json: async () => ({}) })
      : realFetch(u, o)
    C.$('themeBtn').click()   // light -> dark
    ok(await waitFor(() => toastText(C.d).includes('保存到数据库失败'), 'save-failed toast'), 'S3.13 数据库写入失败时提示用户')
    ok(C.d.documentElement.dataset.theme === 'dark' && C.w.SpeakMateStorage.getTheme() === 'dark', 'S3.14 界面和内存里仍是新主题')
    ok(C.w.SpeakMateStorage.hasPendingWrites() && (await dbRows(5113)).speakmate_theme === 'light', 'S3.15 数据库尚未收到该改动，且标记为待保存')
    blocked = false
    ok(await waitFor(() => !C.w.SpeakMateStorage.hasPendingWrites(), 'retry saved', 8000), 'S3.16 服务恢复后自动重试并保存')
    ok((await dbRows(5113)).speakmate_theme === 'dark', 'S3.17 数据库最终拿到新主题')
    ok(await waitFor(() => toastText(C.d).includes('数据库已恢复'), 'recovered toast'), 'S3.18 提示数据库已恢复')
    C.cleanup()
  } finally { servers.cleanup() }
}

;(async () => {
  await suiteMain()
  await suiteQuota()
  await suiteDatabase()
  console.log(failures() ? `\n${failures()} check(s) FAILED` : '\nAll checks passed')
  process.exit(failures() ? 1 : 0)
})().catch(e => { console.error(e); process.exit(1) })
