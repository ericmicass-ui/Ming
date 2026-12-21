<script setup>
import { computed, ref } from 'vue'
import { download, gradePhrase, isDue, library, normPhrase, removePhrase } from '../../stores/library'

const legacy = () => window.SpeakMateLegacy
const query = ref('')

const saved = computed(() => (Array.isArray(library.stats?.phrases) ? library.stats.phrases : []))
const rows = computed(() => {
  const q = query.value.trim().toLowerCase()
  return saved.value
    .map((phrase, index) => ({ phrase, index, data: normPhrase(phrase) }))
    .filter(x => !q || [x.data.en, x.data.zh, x.data.topic].some(v => String(v || '').toLowerCase().includes(q)))
})
const dueCount = computed(() => saved.value.filter(isDue).length)

function exportCsv() {
  download('speakmate_phrases.csv', window.SpeakMateUtils.phrasesToCsv(saved.value), 'text/csv;charset=utf-8')
}
function remove(index) {
  if (!confirm('确定从收藏中删除这条表达吗？')) return
  removePhrase(index)
}
</script>

<template>
  <div class="history-toolbar library-toolbar">
    <input v-model="query" class="history-search" type="search" placeholder="搜索英文表达、中文释义或场景…" aria-label="搜索收藏">
    <button class="btn subtle" type="button" @click="exportCsv">导出 CSV</button>
    <button class="btn" type="button" @click="legacy().openReview(legacy().openLibrary)">今日待复习</button>
  </div>
  <div class="history-summary">共收藏 {{ saved.length }} 条表达 · 今日待复习 {{ dueCount }} 条</div>
  <div class="library-list">
    <div v-if="!rows.length" class="empty-panel">
      {{ saved.length ? '没有找到匹配的收藏内容。' : '还没有收藏表达。练习中遇到实用句子，可以点击加号收藏。' }}
    </div>
    <article v-for="row in rows" :key="row.index" class="library-item favorite-card">
      <div class="favorite-content">
        <div class="library-en">{{ row.data.en }}</div>
        <div class="library-zh">{{ [row.data.zh, row.data.topic].filter(Boolean).join(' · ') || '收藏表达' }}</div>
        <span class="favorite-due">{{ isDue(row.phrase) ? '待复习' : '已安排复习' }}</span>
      </div>
      <div class="library-actions">
        <button type="button" @click="gradePhrase(row.phrase, true)">记住了</button>
        <button type="button" @click="legacy().copyText(row.data.en)">复制</button>
        <button type="button" class="danger-quiet" @click="remove(row.index)">删除</button>
      </div>
    </article>
  </div>
</template>
