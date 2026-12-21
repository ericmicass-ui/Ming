<script setup>
import SceneSelector from './SceneSelector.vue'
import PracticeConfig from './PracticeConfig.vue'
import { practiceState, launchPractice } from '../../stores/practice'
import { chatState } from '../../stores/chat'

// The sidebar's "练习大厅" leaves the workbench without ending the conversation; this is the way back to it.
function resumePractice() {
  window.SpeakMateLegacy?.switchScreen('practice')
}
</script>

<template>
  <section id="hubScreen" class="screen">
    <div class="hidden" id="topics" aria-hidden="true"></div>
    <textarea class="hidden" id="customTopic" aria-hidden="true"></textarea>
    <header class="page-header">
      <div>
        <div class="eyebrow">SPEAKMATE / LEARNING SPACE</div>
        <h1>今天想练习什么？</h1>
        <p>从一个熟悉的场景开始，把英语真正用进交流里。</p>
      </div>
      <div class="header-actions">
        <button v-if="chatState.messages.length" class="btn secondary resume-btn" id="resumeBtn" type="button" @click="resumePractice">
          {{ chatState.active ? '▶ 返回进行中的练习' : '查看刚结束的练习' }}
        </button>
        <button class="btn review hidden" id="reviewBtn" type="button"></button>
      </div>
    </header>

    <section class="stats-strip" aria-label="学习概览">
      <div class="stat-card"><span class="stat-label">累计练习</span><strong id="statSessions">0</strong><small>次</small></div>
      <div class="stat-card"><span class="stat-label">表达轮数</span><strong id="statTurns">0</strong><small>轮</small></div>
      <div class="stat-card"><span class="stat-label">收藏表达</span><strong id="statWords">0</strong><small>条</small></div>
      <div class="stat-card today-stat"><span class="stat-label">今日练习</span><strong id="todayTurns">0</strong><small>/ 10 轮</small><div class="mini-progress"><i id="todayProgress"></i></div></div>
    </section>

    <div class="hub-grid">
      <section class="setup-card">
        <div class="section-heading">
          <div><span class="step-label">START A SESSION</span><h2>选择今天的练习内容</h2></div>
          <span class="subtle-label">先选主题，再按需要调整难度</span>
        </div>
        <SceneSelector />
        <div class="form-divider"></div>
        <PracticeConfig />
        <button
          class="btn primary start-btn"
          id="startBtn"
          type="button"
          :disabled="practiceState.loading"
          @click="launchPractice"
        >
          <span>{{ practiceState.loading ? '正在创建场景…' : '开始练习' }}</span>
          <span aria-hidden="true">→</span>
        </button>
        <div id="setupError" class="error hidden" role="alert" aria-live="polite"></div>
        <div v-if="practiceState.error" class="error" role="alert">{{ practiceState.error }}</div>
        <div class="privacy-note">练习记录保存在本机数据库；AI 对话内容会发送至 DeepSeek 以生成回复。</div>
      </section>

      <aside class="hub-aside">
        <div class="welcome-card">
          <div class="welcome-icon">Aa</div>
          <span class="step-label">A SMALL STEP EVERY DAY</span>
          <h2>先表达出来，再一点点说得更好。</h2>
          <p>不需要提前准备完美答案。尝试表达，接收反馈，再把真正有用的句子留下来。</p>
          <div class="welcome-rule"></div>
          <div class="welcome-foot"><span>建议每日练习</span><strong>10 轮表达</strong></div>
        </div>
        <div class="section-card">
          <div class="section-heading compact"><h3>练习小建议</h3><span class="tip-mark">✦</span></div>
          <ul class="tip-list">
            <li>先用自己会的词表达，不必逐字翻译。</li>
            <li>遇到不会的句子，可以在练习中向知识助手提问。</li>
            <li>结束后回顾纠错内容，把实用表达收藏起来。</li>
          </ul>
        </div>
      </aside>
    </div>
  </section>
</template>
