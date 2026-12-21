<script setup>
import { nextTick, ref, watch } from 'vue'
import { chatState } from '../../stores/chat'

const log = ref(null)
const input = ref(null)

watch(() => chatState.messages.length, async () => {
  await nextTick()
  if (log.value) log.value.scrollTop = log.value.scrollHeight
})
watch(() => chatState.busy, async (busy) => {
  if (!busy && chatState.active) {
    await nextTick()
    // Do not pull focus out of an open dialog (hint list, review, history …).
    const modal = document.getElementById('modalBackdrop')
    if (modal && !modal.classList.contains('hidden')) return
    input.value?.focus()
  }
})

function send() {
  const answer = chatState.answer.trim()
  if (!answer || !chatState.active || chatState.busy) return
  const legacyInput = document.getElementById('answer')
  const legacySend = document.getElementById('sendBtn')
  if (!legacyInput || !legacySend) return
  legacyInput.value = answer
  legacyInput.dispatchEvent(new Event('input', { bubbles: true }))
  legacySend.click()
}
function requestHint() { document.getElementById('hintBtn')?.click() }
function notify(message) {
  window.dispatchEvent(new CustomEvent('speakmate:toast', { detail: { message } }))
}
function clearAnswer() {
  chatState.answer = ''
  const node = document.getElementById('answer')
  if (node) node.value = ''
}
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text)
    notify('已复制')
  } catch {
    notify('复制失败，请检查浏览器权限')
  }
}
</script>

<template>
  <div class="chat-vue-shell">
    <div ref="log" class="chatlog chat-vue-log" aria-live="polite">
      <div v-if="!chatState.messages.length" class="empty-state">
        <div class="empty-illustration">Hi</div>
        <strong>正在为你准备练习</strong>
        <p>AI 对话伙伴即将进入角色。</p>
      </div>
      <template v-for="message in chatState.messages" :key="message.id">
        <div class="bubble-row" :class="{ me: message.who === 'me' }">
          <div class="avatar">{{ message.who === 'me' ? 'YOU' : 'AI' }}</div>
          <div class="bubble">
            <div class="speaker">{{ message.who === 'me' ? '你的英文表达' : '对话伙伴' }}</div>
            <div v-if="message.original && message.original !== message.en" class="muted learner-original">你的原话：{{ message.original }}</div>
            <div class="english">{{ message.en }}</div>
            <template v-if="message.zh">
              <div class="translation" :class="{ open: message.translationOpen }">{{ message.zh }}</div>
              <button class="mini" type="button" @click="message.translationOpen = !message.translationOpen">
                {{ message.translationOpen ? '收起中文' : '显示中文' }}
              </button>
            </template>
            <div class="bubble-tools">
              <button class="mini" type="button" @click="copy(message.en)">复制英文</button>
            </div>
          </div>
        </div>
        <div v-if="message.feedback" class="coach-card">
          <div class="coach-top"><strong>本轮反馈</strong></div>
          <div v-for="(mistake, index) in message.feedback.mistakes || []" :key="index" class="coach-line">
            <span class="mist-wrong">{{ mistake.wrong }}</span> → <span class="mist-right">{{ mistake.right }}</span>
          </div>
          <div v-if="message.feedback.alternative" class="coach-line">
            <span class="coach-label">更自然的说法</span><div>{{ message.feedback.alternative }}</div>
          </div>
          <div v-if="message.feedback.tip || message.feedback.focus" class="coach-line">
            <span class="coach-label">为什么</span><div>{{ message.feedback.tip || message.feedback.focus }}</div>
          </div>
          <div v-if="!(message.feedback.mistakes || []).length && !message.feedback.alternative && !message.feedback.tip && !message.feedback.focus" class="coach-line coach-ok">✓ 这句说得很自然，不需要修改。</div>
        </div>
      </template>
    </div>
    <div v-if="chatState.busy" class="loading-state">
      <span class="spinner"></span><span>{{ chatState.loadingText }}</span>
    </div>
    <div v-if="chatState.error" class="error">{{ chatState.error }}</div>
    <div class="composer chat-vue-composer">
      <label for="vueAnswer" class="composer-label">你的回答</label>
      <div class="composer-box">
        <textarea id="vueAnswer" ref="input" v-model="chatState.answer"
          placeholder="输入你想表达的内容，可以使用中文或英文…"
          :disabled="!chatState.active || chatState.busy"
          @keydown.ctrl.enter.prevent="send" @keydown.meta.enter.prevent="send"></textarea>
        <div class="composer-tools">
          <button class="tool-button clear-tool" type="button" @click="clearAnswer" :disabled="!chatState.answer">清空</button>
        </div>
      </div>
      <div class="composer-footer">
        <span class="composer-tip">{{ chatState.active ? '尝试用英文表达，不确定时也可以先用中文。' : '开始一个练习后即可发送回答。' }}</span>
        <div class="send-actions">
          <button class="btn hint-button" type="button" :disabled="!chatState.active || chatState.busy" @click="requestHint">给我一点提示</button>
          <button class="btn primary send-button" type="button" :disabled="!chatState.active || chatState.busy || !chatState.answer.trim()" @click="send">发送回答 →</button>
        </div>
      </div>
    </div>
  </div>
</template>
