<script setup>
import { computed, ref } from 'vue'
import { SESSION_LIMIT, download, importSessions, levelLabel, refreshSessions, removeSession, sessions, toast } from '../../stores/library'

const legacy = () => window.SpeakMateLegacy
const query = ref('')
const fileInput = ref(null)

// Always show what is on disk when the dialog opens.
refreshSessions()

const saved = computed(() =>
  sessions.value
    .filter(x => x && Array.isArray(x.history))
    .slice()
    .sort((a, b) => (b.updatedAt || b.id || 0) - (a.updatedAt || a.id || 0))
)
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return saved.value.filter(item =>
    !q || String(item.topic || '').toLowerCase().includes(q) ||
    item.history.some(m => String(m.content || '').toLowerCase().includes(q)))
})

const when = item => new Date(item.updatedAt || item.id || Date.now()).toLocaleString()
const preview = item =>
  (item.history.find(x => x.role === 'user')?.content || item.history[0]?.content || '暂无对话内容').slice(0, 130)

function exportAll() {
  download('speakmate_sessions.json', JSON.stringify(saved.value, null, 2), 'application/json;charset=utf-8')
}

async function onImport(event) {
  const input = event.target
  const file = input.files?.[0]
  if (!file) return
  try {
    toast('已导入 ' + importSessions(await file.text()) + ' 条新记录')
  } catch (e) {
    toast('导入失败：' + e.message)
  } finally {
    try { input.value = '' } catch { /* some environments forbid resetting a file input */ }
  }
}

function remove(item) {
  if (!confirm('确定删除这条练习记录吗？')) return
  removeSession(item.id)
}
</script>

<template>
  <div class="history-toolbar">
    <input v-model="query" class="history-search" type="search" placeholder="搜索场景名称或对话内容…" aria-label="搜索练习记录">
    <button class="btn subtle" type="button" :disabled="!saved.length" @click="exportAll">导出 JSON</button>
    <button class="btn" type="button" @click="fileInput.click()">导入记录</button>
    <input ref="fileInput" type="file" accept="application/json,.json" hidden @change="onImport">
  </div>
  <div class="history-summary">共保存 {{ saved.length }} 条记录 · 最多保留最近 {{ SESSION_LIMIT }} 条，建议定期导出备份</div>
  <div class="history-list">
    <div v-if="!filtered.length" class="empty-panel">
      {{ saved.length ? '没有找到匹配的练习记录。' : '还没有练习记录。完成练习后，系统会自动保存对话和复盘。' }}
    </div>
    <article v-for="item in filtered" :key="item.id" class="history-card">
      <div class="history-card-main">
        <h4>{{ item.topic || '未命名场景' }}</h4>
        <p class="history-meta">{{ when(item) }} · {{ levelLabel(item.level) }} · {{ item.turns || 0 }} 轮对话</p>
        <p class="history-preview">{{ preview(item) }}</p>
      </div>
      <div class="history-card-actions">
        <button class="btn subtle" type="button" @click="legacy().restoreSession(item.id)">继续练习</button>
        <button v-if="item.summary" class="btn" type="button" @click="legacy().renderSessionSummary(item.summary, item.topic, legacy().openHistory)">查看复盘</button>
        <button class="btn danger-quiet" type="button" @click="remove(item)">删除</button>
      </div>
    </article>
  </div>
</template>
