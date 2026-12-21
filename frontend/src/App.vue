<script setup>
import { onMounted } from 'vue'
import AppSidebar from './components/AppSidebar.vue'
import MainWorkspace from './components/MainWorkspace.vue'
import GlobalOverlays from './components/GlobalOverlays.vue'
import { chatState, resetChat, appendChatMessage, setChatBusy, setChatError } from './stores/chat'
import { practiceState, practiceTopics } from './stores/practice'
import { initLibrary, refreshSessions, reloadStats, toast } from './stores/library'
import { mountView } from './modalViews'

// The legacy application is a classic browser script, not an ES module.
// Vite must copy it as a public asset and the browser loads it after Vue mounts
// the DOM nodes that the legacy code binds to.
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = src
    script.defer = true
    script.onload = resolve
    script.onerror = () => reject(new Error(`无法加载脚本：${src}`))
    document.body.appendChild(script)
  })
}

onMounted(async () => {
  // Dialog views and the shared data store are Vue-owned; the practice controller reaches them through these two bridges.
  window.SpeakMateViews = { mount: mountView }
  window.SpeakMateLibrary = { init: initLibrary, reloadStats, refreshSessions }
  // Lets the legacy controller keep the practice hub in step with a restored session.
  window.SpeakMatePractice = {
    apply({ topic, level, mode, custom }) {
      if (practiceTopics.some(item => item.name === topic)) practiceState.selectedTopic = topic
      if (['beginner', 'intermediate', 'advanced'].includes(level)) practiceState.level = level
      if (['guided', 'immersion', 'interview'].includes(mode)) practiceState.mode = mode
      practiceState.customTopic = typeof custom === 'string' ? custom : ''
      practiceState.error = ''
    }
  }
  window.SpeakMateChat = {
    reset: resetChat,
    append: appendChatMessage,
    setActive(value) { chatState.active = Boolean(value) },
    setBusy: setChatBusy,
    setError: setChatError,
    setFeedback(feedback) {
      const lastLearnerMessage = [...chatState.messages].reverse().find(item => item.who === 'me')
      if (lastLearnerMessage) lastLearnerMessage.feedback = feedback
    },
    setAnswer(value) { chatState.answer = value }
  }
  // Hot reload re-mounts this component; loading the controller twice would register every listener twice.
  if (window.SpeakMateLegacy) return
  try {
    const base = import.meta.env.BASE_URL
    await loadScript(`${base}legacy/utils.js`)
    await loadScript(`${base}legacy/storage.js`)
    // Choose the data backend (SQLite via the server, localStorage as fallback) before the controller reads anything.
    const loaded = await window.SpeakMateStorage.load({
      onError: error => toast(error && error.permanent
        // Permanent refusal (HTTP 400/413/422...): retrying cannot help, so say so instead of promising a retry.
        ? '数据无法保存到本地数据库（服务器拒绝了这次写入，HTTP ' + (error.status || '错误') + '）。内容暂存在当前页面，请先在设置里导出完整备份，再缩减数据后重试；关闭页面会丢失这部分数据。'
        : '保存到数据库失败，数据暂存在当前页面，会自动重试。请先不要关闭页面。'),
      onRecovered: () => toast('数据库已恢复，数据已保存。')
    })
    window.addEventListener('beforeunload', event => {
      // Writes reach the database within milliseconds; this only fires if a save is still outstanding.
      if (window.SpeakMateStorage.hasPendingWrites()) { event.preventDefault(); event.returnValue = '' }
    })
    await loadScript(`${base}legacy/app.js`)
    if (loaded.mode === 'local') toast('无法连接数据库，暂时使用浏览器存储。')
    else if (loaded.imported.length) toast('已把浏览器中的旧数据导入数据库（原数据保留为备份）。')
  } catch (error) {
    console.error('SpeakMate legacy compatibility layer failed:', error)
    const toast = document.getElementById('toast')
    if (toast) {
      toast.textContent = '部分旧版功能加载失败，请刷新页面或检查程序文件。'
      toast.classList.add('show')
    }
  }
})
</script>

<template>
  <div class="app-layout">
    <AppSidebar />
    <MainWorkspace />
  </div>
  <GlobalOverlays />
</template>
