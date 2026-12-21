// End-to-end test: real Flask server + fake DeepSeek + real Vue bundle + legacy controller, run inside jsdom.
// Usage: cd frontend && npm install && npm run test:e2e   (needs Python deps from requirements.txt)
// Boots through the shared harness (tests/e2e/harness.js) so Python discovery and the
// jsdom<->Node AbortSignal translation exist in exactly one place.
const { boot, sleep, waitFor, ok, failures } = require('./e2e/harness')

const MOCK = 8791, APP = 5057

async function main() {
  let cleanup = () => {}
  let crashed = 0
  try {
    const h = await boot({ mockPort: MOCK, appPort: APP })
    cleanup = h.cleanup
    const w = h.w, d = h.d
    const $ = h.$, $$ = h.$$
    ok(await waitFor(() => w.SpeakMateStart && w.SpeakMateLegacy, 'legacy controller loaded'), '旧版控制器加载完成')
    ok(await waitFor(() => $('statusText').textContent.includes('已配置'), 'health'), '健康检查显示 AI 服务已配置')

    // ---- start a practice from the Vue hub ----
    $('startBtn').click()
    ok(await waitFor(() => !$('practiceScreen').classList.contains('hidden'), 'practice screen'), '点击开始后进入练习工作台')
    ok(await waitFor(() => $$('.chat-vue-log .bubble').length === 1, 'opening bubble'), 'Vue 对话窗口显示 AI 开场白')
    ok(!$('vueAnswer').disabled, '输入框在练习开始后可用')
    ok(!$$('.send-actions .btn')[0].disabled, '“给我一点提示”按钮可用')

    // ---- send an answer through the Vue composer ----
    const box = $('vueAnswer')
    box.value = '我想要一杯 flat white'
    box.dispatchEvent(new w.Event('input', { bubbles: true }))
    await waitFor(() => !$$('.send-button')[0].disabled, 'send enabled')
    $$('.send-button')[0].click()
    ok(await waitFor(() => $$('.chat-vue-log .bubble').length === 3, 'reply bubbles'), '发送后 Vue 窗口出现“我的表达”和 AI 回复')
    ok(!/\u6717\u8bfb|\u8bed\u97f3|\u8ddf\u8bfb/.test(d.body.textContent) && !d.querySelector('#voiceBtn, #voiceLanguage, #speechRate, #autoRead, .voice-language, .rate-select'), '\u5bf9\u8bdd\u7a97\u53e3\u6ca1\u6709\u4efb\u4f55\u8bed\u97f3\u63a7\u4ef6\uff08\u6717\u8bfb/\u8bed\u97f3\u8f93\u5165/\u8ddf\u8bfb\u5df2\u79fb\u9664\uff09')
    ok($$('.chat-vue-log .coach-card').length === 1 && d.querySelector('.coach-card .mist-wrong')?.textContent === 'I want coffee', '本轮反馈卡片显示在 Vue 窗口')
    ok(await waitFor(() => $('vueAnswer').value === '', 'cleared'), '发送成功后输入框已清空')
    ok(await waitFor(() => !d.querySelector('.chat-vue-shell .loading-state'), 'idle'), '忙碌状态已结束')

    // ---- hint fills the Vue composer ----
    $$('.send-actions .btn')[0].click()
    await waitFor(() => !$('modalBackdrop').classList.contains('hidden'), 'hint modal')
    $$('#modalBody .library-item button')[0].click()
    ok(await waitFor(() => $('vueAnswer').value === 'A flat white, please.', 'hint used'), '“使用这句”会把提示写入 Vue 输入框')

    // ---- error surfaces in Vue window ----
    w.SpeakMateChat.setError('测试错误')
    ok(await waitFor(() => d.querySelector('.chat-vue-shell .error'), 'error shown'), 'Vue 窗口可显示错误')
    w.SpeakMateChat.setError('')

    // ---- sidebar highlight returns after closing a modal ----
    $('navHistory').click()
    await waitFor(() => !$('modalBackdrop').classList.contains('hidden'), 'history modal')
    ok($('navHistory').classList.contains('active'), '打开历史后侧边栏高亮“练习历史”')
    $('modalCloseBottom').click()
    ok(await waitFor(() => $('navHub').classList.contains('active') && !$('navHistory').classList.contains('active'), 'nav restored'), '关闭弹窗后侧边栏高亮回到“练习大厅”')

    // ---- end session, then restore it from history ----
    $('endBtn').click()
    ok(await waitFor(() => $('modalTitle').textContent === '本次练习复盘', 'summary'), '结束练习后生成复盘')
    ok($('vueAnswer').disabled, '结束练习后输入框被禁用')
    $('modalCloseBottom').click()
    $('navHistory').click()
    await waitFor(() => $$('.history-card').length === 1, 'history card')
    $$('.topic-grid .topic')[2].click()   // hub currently points at a different topic than the saved session
    $$('#levels button')[0].click()
    $$('.history-card .btn.subtle')[0].click()
    ok(await waitFor(() => $$('.chat-vue-log .bubble').length === 3, 'restored bubbles'), '从历史恢复后 Vue 窗口显示完整对话')
    ok($$('.chat-vue-log .coach-card').length === 1, '恢复后保留本轮反馈卡片')
    ok(!$('vueAnswer').disabled, '恢复后可继续输入')

    // restored session also re-selects its topic/level/mode on the hub
    const activeTopics = () => $$('.topic-grid .topic.active')
    ok(activeTopics().length === 1 && activeTopics()[0].textContent.includes('日常生活'), '恢复记录后练习大厅的主题选择与记录一致')
    ok($$('#levels button.active')[0]?.dataset.value === 'intermediate', '恢复记录后难度选择与记录一致')

    // ---- tutor ----
    $('tutorInput').value = '这句话什么意思'
    $('tutorSend').click()
    ok(await waitFor(() => $$('.tutor-message.assistant').length === 1, 'tutor answer'), '知识助手可正常回答')
  } catch (e) {
    console.error(e)
    crashed++
  } finally {
    cleanup()
  }
  const failed = failures() + crashed
  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed')
  process.exit(failed ? 1 : 0)
}
main()
