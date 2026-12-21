<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'

const activeNav = ref('hub')
const navItems = [
  { id: 'hub', legacyId: 'navHub', icon: '⌂', label: '练习大厅' },
  { id: 'history', legacyId: 'navHistory', icon: '↺', label: '练习历史' },
  { id: 'favorites', legacyId: 'navFavorites', icon: '✳', label: '我的收藏' },
  { id: 'stats', legacyId: 'navStats', icon: '▤', label: '学习统计' }
]

function syncNavigation(event) {
  const next = event?.detail?.view
  if (['hub', 'history', 'favorites', 'stats', 'settings'].includes(next)) {
    activeNav.value = next
  }
}

function navigate(view) {
  const legacy = window.SpeakMateLegacy
  if (!legacy) {
    window.dispatchEvent(new CustomEvent('speakmate:toast', { detail: { message: '页面正在初始化，请稍后重试。' } }))
    return
  }

  if (view === 'hub') legacy.switchScreen('hub')
  else if (view === 'history') legacy.openHistory()
  else if (view === 'favorites') legacy.openLibrary()
  else if (view === 'stats') legacy.openStats()
  else if (view === 'settings') legacy.openSettings()
}

onMounted(() => window.addEventListener('speakmate:navigate', syncNavigation))
onBeforeUnmount(() => window.removeEventListener('speakmate:navigate', syncNavigation))
</script>

<template>
  <aside class="sidebar">
    <a class="brand" href="#" aria-label="SpeakMate 首页" @click.prevent="navigate('hub')">
      <span class="brand-mark">S</span>
      <span class="brand-copy"><strong>SpeakMate</strong><small>AI 英语口语教练</small></span>
    </a>
    <div class="nav-caption">学习空间</div>
    <nav class="side-nav" aria-label="主导航">
      <button
        v-for="item in navItems"
        :key="item.id"
        class="nav-item"
        :class="{ active: activeNav === item.id }"
        :id="item.legacyId"
        type="button"
        :aria-current="activeNav === item.id ? 'page' : undefined"
        @click="navigate(item.id)"
      >
        <span class="nav-icon" aria-hidden="true">{{ item.icon }}</span>{{ item.label }}
      </button>
    </nav>
    <div class="sidebar-spacer"></div>
    <div class="sidebar-status" role="status" aria-live="polite">
      <span class="status-dot" id="statusDot"></span>
      <span id="statusText">正在检查 AI 服务…</span>
    </div>
    <button class="nav-item" id="navSettings" type="button" :class="{ active: activeNav === 'settings' }" :aria-current="activeNav === 'settings' ? 'page' : undefined" @click="navigate('settings')">
      <span class="nav-icon" aria-hidden="true">⚙</span>设置
    </button>
    <div class="sidebar-bottom">
      <button class="sidebar-icon" id="themeBtn" type="button" title="切换主题" aria-label="切换主题">☾</button>
      <button class="sidebar-icon" id="helpBtn" type="button" title="使用说明" aria-label="使用说明">?</button>
      <span class="version-label">DESKTOP READY</span>
    </div>
  </aside>
</template>
