// Regression suite for page/dialog switching: history <-> summary <-> favourites <-> review <-> practice,
// plus slow-AI races (summary / hint arriving after the user opened another dialog).
// Usage: cd frontend && npm run test:e2e:modals
const { boot, sleep, waitFor, ok, failures } = require('./e2e/harness')

const NOW = Date.now()
const session = (id, extra = {}) => ({
  id, topic: '日常生活', level: 'intermediate', mode: 'guided', turns: 1, updatedAt: id,
  history: [{ role: 'assistant', content: 'Hi, what can I get you?' }, { role: 'user', content: 'I want coffee' }, { role: 'assistant', content: 'Sure.' }],
  turnDetails: [{ original: '我要咖啡', corrected: 'I want coffee', feedback: { tip: '礼貌', mistakes: [] }, ai_en: 'Sure.', ai_zh: '好的' }],
  phrases: [], summary: null, ...extra
})
const SUMMARY = { overall: '不错的一次练习。', strengths: ['开口很主动'], improvements: ['注意礼貌用语'], key_phrases: [], homework: ['再练一次'] }
const stats = () => ({
  sessions: 1, turns: 1, mistakes: [], today: { date: new Date().toLocaleDateString(), turns: 0 },
  phrases: [
    { en: 'Could I get a flat white?', zh: '我可以要一杯 flat white 吗？', topic: '日常生活', addedAt: 1, due: 1, step: 0 },
    { en: 'No worries', zh: '没关系', topic: '日常生活', addedAt: 2, due: 2, step: 0 }
  ]
})
const btn = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(text))

async function suiteNavigation() {
  console.log('\n## A. 历史 / 复盘 / 收藏 / 复习 之间的切换')
  const { w, d, $, $$, errors, cleanup } = await boot({
    mockPort: 8801, appPort: 5101,
    seed: { speakmate_sessions: [session(1000, { summary: SUMMARY })], speakmate_v2: stats() }
  })
  try {
    $('navHistory').click()
    ok(await waitFor(() => $$('.history-card').length === 1, 'history'), 'A1 打开练习历史显示 1 条记录')
    btn(d, '查看复盘').click()
    ok($('modalTitle').textContent === '本次练习复盘', 'A2 点击“查看复盘”显示复盘')
    const back = btn($('modalBody'), '返回练习历史')
    ok(!!back, 'A3 复盘页提供“返回练习历史”，不必关闭再重开')
    if (back) { back.click(); ok($$('.history-card').length === 1 && $('modalTitle').textContent === '练习历史', 'A4 返回后重新看到历史列表') }
    ok($('navHistory').classList.contains('active'), 'A5 返回历史后侧边栏仍高亮“练习历史”')
    $('modalCloseBottom').click()

    $('navFavorites').click()
    ok(await waitFor(() => $$('.favorite-card').length === 2, 'library'), 'A6 打开我的收藏显示 2 条')
    btn(d, '今日待复习').click()
    ok($('modalTitle').textContent === '今日短语复习', 'A7 进入今日短语复习')
    for (let i = 0; i < 2; i++) {
      btn($('modalBody'), '显示英文答案')?.click()
      btn($('modalBody'), '记住了')?.click()
    }
    // the review dialog is a Vue view: its DOM updates on the next tick, so wait for the empty state
    ok(await waitFor(() => $('modalBody').textContent.includes('今天没有待复习'), 'review empty state'), 'A8 复习完成后显示空状态')
    const backLib = btn($('modalBody'), '返回我的收藏')
    ok(!!backLib, 'A9 复习空状态提供“返回我的收藏”')
    if (backLib) { backLib.click(); ok($$('.favorite-card').length === 2, 'A10 返回后重新看到收藏列表') }
    $('modalCloseBottom').click()
    ok(await waitFor(() => $('navHub').classList.contains('active'), 'nav'), 'A11 关闭后侧边栏回到“练习大厅”')
    ok($('reviewBtn').classList.contains('hidden'), 'A12 复习完毕后大厅“今日复习”按钮隐藏')

    // rapid switching must never leave a stale dialog title/body combination
    for (const id of ['navHistory', 'navFavorites', 'navStats', 'navSettings', 'navHistory']) $(id).click()
    ok($('modalTitle').textContent === '练习历史' && $$('.history-card').length === 1, 'A13 连续快速切换后弹窗内容与最后一次点击一致')
    $('modalClose').click()
    ok($('modalBackdrop').classList.contains('hidden'), 'A14 快速切换后弹窗仍能正常关闭')
  } finally { ok(errors.length === 0, 'A15 控制台无报错' + (errors.length ? '：' + errors.join(' | ') : '')); cleanup() }
}

async function suiteRaces() {
  console.log('\n## B. 慢速 AI 响应与弹窗竞态')
  const { w, d, $, $$, errors, cleanup } = await boot({
    mockPort: 8802, appPort: 5102, mockEnv: { MOCK_DELAY_SUMMARY: '1.2', MOCK_DELAY_HINT: '1.2' },
    seed: { speakmate_sessions: [session(1000)], speakmate_v2: stats() }
  })
  try {
    $('startBtn').click()
    await waitFor(() => !$('practiceScreen').classList.contains('hidden'), 'practice')
    await waitFor(() => $$('.chat-vue-log .bubble').length === 1, 'opening')

    // B1: leave the practice screen -> the running conversation must stay reachable
    $('navHub').click()
    ok(!!btn($('hubScreen'), '返回进行中的练习'), 'B1 回到大厅后出现“返回进行中的练习”入口')
    btn($('hubScreen'), '返回进行中的练习')?.click()
    ok(!$('practiceScreen').classList.contains('hidden'), 'B2 点击入口回到练习工作台')

    // B3: hint arrives after the user opened history -> must not overwrite the history dialog
    $$('.send-actions .btn')[0].click()
    await sleep(150)
    // B8: the hint request is genuinely in flight (busy) -> "开始练习" must explain itself instead of silently doing nothing
    $('toast').textContent = ''
    await w.SpeakMateLegacy.start()
    ok(/稍候|处理/.test($('toast').textContent), 'B8 AI 忙碌时点击开始会提示“AI 正在处理”：' + JSON.stringify($('toast').textContent))
    $('navHistory').click()
    await sleep(1700)
    ok($('modalTitle').textContent === '练习历史' && $$('.history-card').length >= 1, 'B3 提示回来时不覆盖已打开的“练习历史”')
    $('modalClose').click()

    // B4: user closes the "generating review" dialog and opens history; review arrives later
    const box = $('vueAnswer'); box.value = '我想要一杯 flat white'; box.dispatchEvent(new w.Event('input', { bubbles: true }))
    await waitFor(() => !$$('.send-button')[0].disabled, 'send enabled'); $$('.send-button')[0].click()
    await waitFor(() => $$('.chat-vue-log .bubble').length === 3, 'reply')
    await waitFor(() => !d.querySelector('.chat-vue-shell .loading-state'), 'idle')
    $('endBtn').click()
    await waitFor(() => $('modalTitle').textContent.includes('正在生成'), 'summary loading')
    $('modalClose').click()
    $('navHistory').click()
    await sleep(1800)
    ok($('modalTitle').textContent === '练习历史', 'B4 复盘生成完成时不覆盖已打开的“练习历史”')
    ok($('toast').textContent.includes('复盘已生成'), 'B5 复盘在后台完成时给出提示：' + JSON.stringify($('toast').textContent))
    ok($$('.history-card').length >= 1, 'B6 历史列表内容保持完整')
    // the history list is a live Vue view: the review that just finished shows up on its card without reopening the dialog
    ok(await waitFor(() => !!btn($('modalBody'), '查看复盘'), 'live review button'), 'B6b 后台生成的复盘直接出现在已打开的历史列表里')
    $('modalClose').click()
    // review is still reachable afterwards
    $('navHistory').click()
    ok(!!btn(d, '查看复盘'), 'B7 复盘已保存，可在历史中查看')
    $('modalClose').click()
  } finally { ok(errors.length === 0, 'B9 控制台无报错' + (errors.length ? '：' + errors.join(' | ') : '')); cleanup() }
}

async function suiteLimit() {
  console.log('\n## C. 数据保护')
  const many = Array.from({ length: 35 }, (_, i) => session(1000 + i))
  const { w, $, $$, errors, cleanup } = await boot({ mockPort: 8803, appPort: 5103, seed: { speakmate_sessions: many, speakmate_v2: stats() } })
  try {
    $('startBtn').click()
    await waitFor(() => $$('.chat-vue-log .bubble').length === 1, 'opening')
    const saved = JSON.parse(w.SpeakMateStorage.raw('speakmate_sessions'))
    ok(saved.length === 36, 'C1 已有 35 条记录时新增一条后应保留 36 条（实际 ' + saved.length + '），不得静默丢弃旧记录')
  } finally { ok(errors.length === 0, 'C2 控制台无报错' + (errors.length ? '：' + errors.join(' | ') : '')); cleanup() }
}

async function suiteCorrupt() {
  console.log('\n## D. 损坏数据不被无声覆盖')
  const { w, $, $$, errors, cleanup } = await boot({ mockPort: 8804, appPort: 5104, seed: { speakmate_sessions: '{broken-json', speakmate_v2: stats() } })
  try {
    ok(await waitFor(() => $('statusText').textContent.includes('已配置'), 'health'), 'D0 页面在历史数据损坏时仍能正常加载')
    $('startBtn').click()
    await waitFor(() => $$('.chat-vue-log .bubble').length === 1, 'opening')
    ok(w.SpeakMateStorage.raw('speakmate_sessions_unreadable') === '{broken-json', 'D1 覆盖前已把损坏的原始数据另存一份')
    ok(Array.isArray(JSON.parse(w.SpeakMateStorage.raw('speakmate_sessions'))) && JSON.parse(w.SpeakMateStorage.raw('speakmate_sessions')).length === 1, 'D2 新练习记录正常保存')
  } finally { ok(errors.length === 0, 'D3 控制台无报错' + (errors.length ? '：' + errors.join(' | ') : '')); cleanup() }
}

;(async () => {
  try { await suiteNavigation(); await suiteRaces(); await suiteLimit(); await suiteCorrupt() } catch (e) { console.error(e); process.exitCode = 1; return }
  const f = failures()
  console.log(f ? `\n${f} check(s) FAILED` : '\nAll checks passed')
  process.exit(f ? 1 : 0)
})()
