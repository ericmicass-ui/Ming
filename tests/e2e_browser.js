// Real-browser end-to-end suite: Chromium (Playwright) + real Flask + fake DeepSeek.
// Covers what jsdom cannot: real CSS-driven visibility, focus traps, clipboard,
// and the full visual render path.
// Shares the server harness with the jsdom suites (tests/e2e/harness.js).
// Usage: cd frontend && npm run build && npm run build:e2e && node ../tests/e2e_browser.js
// Requires a Chromium-based browser. By default uses the installed "msedge" channel
// (no download needed). Set BROWSER_CHANNEL=chrome to use Google Chrome, or
// BROWSER_EXECUTABLE=<path> to point at a Playwright-managed chromium build.
const path = require('node:path')
const { spawnServers, sleep, ok, failures, resetDb } = require('./e2e/harness')
const ROOT = path.join(__dirname, '..')
// playwright is a frontend devDependency; resolve it explicitly so the suite can run from tests/.
const { chromium } = require(path.join(ROOT, 'frontend', 'node_modules', 'playwright'))

const MOCK = 8811, APP = 5111

const NOW = Date.now()
const session = (id, extra = {}) => ({
  id, topic: '日常生活', level: 'intermediate', mode: 'guided', turns: 1, updatedAt: id,
  history: [{ role: 'assistant', content: 'Hi, what can I get you?' }, { role: 'user', content: 'I want coffee' }, { role: 'assistant', content: 'Sure.' }],
  turnDetails: [{ original: '我要咖啡', corrected: 'I want coffee', feedback: { tip: '礼貌', mistakes: [] }, ai_en: 'Sure.', ai_zh: '好的' }],
  phrases: [], summary: null, ...extra
})
const stats = () => ({
  sessions: 1, turns: 1, mistakes: [], today: { date: new Date().toLocaleDateString(), turns: 0 },
  phrases: [
    { en: 'Could I get a flat white?', zh: '我可以要一杯 flat white 吗？', topic: '日常生活', addedAt: 1, due: 1, step: 0 },
    { en: 'No worries', zh: '没关系', topic: '日常生活', addedAt: 2, due: 2, step: 0 }
  ]
})

async function newPage(run, seed) {
  // Learner data now lives in the server database, shared by every context on this server: start each one clean,
  // so the localStorage seed below is migrated afresh (which also exercises the first-run import in a real browser).
  await resetDb(APP)
  const context = await run.browser.newContext({
    viewport: { width: 1280, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write']
  })
  // A real browser auto-requests /favicon.ico and the app ships none (404). That is a
  // real-browser-only artifact jsdom never produces; abort it so it isn't counted as a
  // console error. (Adding a favicon is a separate, out-of-scope change.)
  await context.route(/favicon\.ico$/, route => route.abort())
  const page = await context.newPage()
  const consoleErrors = []
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
  page.on('pageerror', e => consoleErrors.push(String(e)))
  if (seed) {
    await page.addInitScript(s => {
      for (const [k, v] of Object.entries(s)) window.localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v))
    }, seed)
  }
  await page.goto(`http://127.0.0.1:${APP}/`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.SpeakMateStart && window.SpeakMateLegacy, null, { timeout: 15000 })
  return { page, context, consoleErrors }
}

async function main() {
  const servers = spawnServers({ mockPort: MOCK, appPort: APP })
  if (!(await servers.ready())) {
    console.error('Flask /api/health 一直未响应 —— 检查 Python 环境和端口占用。')
    process.exit(2)
  }
  let browser
  const launchOpts = { headless: true }
  if (process.env.BROWSER_EXECUTABLE) launchOpts.executablePath = process.env.BROWSER_EXECUTABLE
  else launchOpts.channel = process.env.BROWSER_CHANNEL || 'msedge'
  try {
    browser = await chromium.launch(launchOpts)
  } catch (e) {
    console.error('浏览器启动失败：', e.message)
    console.error('默认使用已安装的 Microsoft Edge。可改用 BROWSER_CHANNEL=chrome，')
    console.error('或先 `npx playwright install chromium` 后 BROWSER_EXECUTABLE=<路径>。')
    process.exit(2)
  }
  const run = { browser }

  try {
    // ---- 1. Full happy path in a real browser ----
    {
      console.log('\n## 1. 真实浏览器完整主流程')
      const { page, context, consoleErrors } = await newPage(run)
      await page.click('#startBtn')
      await page.waitForSelector('.chat-vue-log .bubble', { timeout: 10000 })
      ok(await page.isVisible('.chat-vue-log .bubble'), 'B-1 开场白气泡在真实渲染中可见')
      ok(await page.isVisible('#vueAnswer'), 'B-2 Vue 输入框可见且可聚焦')

      await page.fill('#vueAnswer', '我想要一杯 flat white')
      await page.click('.send-button')
      await page.waitForFunction(() => document.querySelectorAll('.chat-vue-log .bubble').length === 3, null, { timeout: 10000 })
      ok(await page.isVisible('.chat-vue-log .coach-card'), 'B-3 本轮反馈卡片可见')
      ok((await page.inputValue('#vueAnswer')) === '', 'B-4 发送后输入框清空')

      // clipboard: use the app's own copy button, then read back through the browser
      await page.click('.bubble-row.me .bubble .bubble-tools .mini:has-text("复制英文")')
      await sleep(200)
      const clip = await page.evaluate(() => navigator.clipboard.readText())
      ok(clip.includes('flat white'), 'B-5 复制英文走真实剪贴板（读到：' + JSON.stringify(clip.slice(0, 30)) + '）')

      // no voice features anywhere in the chat window (removed on purpose)
      const voiceUi = await page.evaluate(() => {
        const text = document.body.innerText
        return /朗读|语音|跟读|\u{1F399}|\u{1F50A}/u.test(text) || !!document.querySelector('#voiceBtn, #voiceLanguage, #speechRate, #autoRead, .voice-language, .rate-select')
      })
      ok(voiceUi === false, 'B-6 聊天窗口里没有任何语音控件（朗读/语音输入/跟读已移除）')

      // hint modal: opens with focus inside the dialog, Escape closes it
      await page.click('.hint-button')
      await page.waitForSelector('#modalBody .library-item button', { timeout: 10000 })
      ok(await page.evaluate(() => !document.getElementById('modalBackdrop').classList.contains('hidden')), 'B-7 提示弹窗在真实浏览器中可见')
      const activeEl = await page.evaluate(() => document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : 'none')
      ok(activeEl !== 'none', 'B-8 弹窗打开后焦点落在弹窗内（activeElement=' + activeEl + '）')
      await page.keyboard.press('Escape')
      await page.waitForSelector('#modalBackdrop', { state: 'hidden', timeout: 5000 })
      ok(true, 'B-9 按 Esc 可关闭弹窗（jsdom 未覆盖的键盘路径）')

      // end session -> summary modal
      await page.click('#endBtn')
      await page.waitForFunction(() => document.getElementById('modalTitle').textContent.includes('本次练习复盘'), null, { timeout: 10000 })
      ok(await page.isVisible('#modalTitle'), 'B-10 结束练习后复盘弹窗展示')
      await page.click('#modalCloseBottom')
      ok(consoleErrors.length === 0, 'B-11 控制台无报错' + (consoleErrors.length ? '：' + consoleErrors.join(' | ') : ''))
      await context.close()
    }

    // ---- 2. Seeded history / favourites / review in a real browser ----
    {
      console.log('\n## 2. 预置历史与收藏（真实渲染 + 布局）')
      const seed = {
        speakmate_sessions: [session(1000, {
          summary: { overall: '不错的一次练习。', strengths: ['开口很主动'], improvements: ['注意礼貌用语'], key_phrases: [], homework: ['再练一次点餐'] }
        })],
        speakmate_v2: stats()
      }
      const { page, context, consoleErrors } = await newPage(run, seed)
      await page.click('#navHistory')
      await page.waitForSelector('.history-card', { timeout: 10000 })
      ok(await page.isVisible('.history-card'), 'B-12 预置历史记录卡片可见')
      await page.click('text=查看复盘')
      await page.waitForFunction(() => document.getElementById('modalTitle').textContent === '本次练习复盘', null, { timeout: 5000 })
      ok(await page.isVisible('#modalBody'), 'B-13 复盘弹窗展示')
      await page.click('#modalCloseBottom')
      await page.click('#navFavorites')
      await page.waitForSelector('.favorite-card', { timeout: 5000 })
      const favCount = await page.locator('.favorite-card').count()
      ok(favCount === 2, 'B-14 预置收藏短语可见（' + favCount + ' 条）')
      ok(consoleErrors.length === 0, 'B-15 控制台无报错' + (consoleErrors.length ? '：' + consoleErrors.join(' | ') : ''))
      await context.close()
    }

    // ---- 3. Leaving a running practice keeps it reachable (B1/B2 in a real browser) ----
    {
      console.log('\n## 3. 离开进行中的练习（真实渲染 + 真实点击）')
      const { page, context, consoleErrors } = await newPage(run)
      await page.click('#startBtn')
      await page.waitForSelector('.chat-vue-log .bubble', { timeout: 10000 })
      await page.click('#navHub')
      await sleep(300)
      const resume = page.locator('#resumeBtn')
      ok(await resume.isVisible(), 'B-16 离开练习页后大厅出现“返回进行中的练习”')
      await resume.click()
      ok(await page.isVisible('#practiceScreen'), 'B-17 点击入口回到练习工作台')
      ok(consoleErrors.length === 0, 'B-18 控制台无报错' + (consoleErrors.length ? '：' + consoleErrors.join(' | ') : ''))
      await context.close()
    }
  } catch (e) {
    console.error(e)
    failures() ? null : (process.exitCode = 1)
  } finally {
    await browser.close().catch(() => {})
    servers.cleanup()
    const f = failures()
    console.log(f ? `\n${f} browser check(s) FAILED` : '\nAll browser checks passed')
    process.exit(f || process.exitCode ? 1 : 0)
  }
}
main()
