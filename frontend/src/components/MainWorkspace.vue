<script setup>
import PracticeHome from "./practice/PracticeHome.vue"
import ChatWindow from "./chat/ChatWindow.vue"
</script>

<template>
<main class="main-area">
    <PracticeHome />

    <section id="practiceScreen" class="screen hidden">
      <header class="workbench-header">
        <div class="workbench-title">
          <button class="back-link" id="backToHub" type="button" aria-label="返回练习大厅"><span class="back-link-icon" aria-hidden="true">←</span><span>返回练习大厅</span></button>
          <h1 id="practiceTitle">口语练习</h1>
          <p id="practiceMeta">正在准备练习场景…</p>
        </div>
        <div class="practice-actions">
          <span class="live-pill"><i></i>练习中</span>
          <button class="btn secondary" id="copyBtn" type="button" disabled>复制对话</button>
          <button class="btn end-button" id="endBtn" type="button" disabled>结束练习</button>
        </div>
      </header>

      <div class="workbench-grid">
        <section class="practice-card">
          <div class="conversation-heading">
            <div><span class="step-label">MAIN CONVERSATION</span><h2>情景对话</h2></div>
            <span class="conversation-note">根据上下文持续交流</span>
          </div>
          <ChatWindow />
          <!-- Hidden compatibility nodes: the existing session controller still owns API/history logic. -->
          <div class="hidden" aria-hidden="true">
            <div id="chatlog"></div>
            <div id="loadingState" class="hidden"><span id="loadingText"></span></div>
            <div id="coachCard" class="hidden"></div>
            <textarea id="answer"></textarea>
            <button id="sendBtn" type="button"></button>
            <button id="hintBtn" type="button"></button>
            <button id="clearInputBtn" type="button"></button>
            <div id="chatError"></div>
          </div>
        </section>

        <aside class="tutor-panel">
          <div class="tutor-header">
            <div class="tutor-avatar">✦</div>
            <div><h2>英语知识助手</h2><p>随时解释，不打断主对话</p></div>
            <span class="online-dot" title="独立助手"></span>
          </div>
          <div class="tutor-context"><span>当前练习</span><strong id="tutorContext">等待练习开始</strong></div>
          <div class="tutor-suggestions" id="tutorSuggestions">
            <span>基于当前对话</span>
            <button type="button" id="tutorExplainLatest" disabled>解释对方刚才的话</button>
            <button type="button" id="tutorImproveLatest" disabled>优化我的上一句</button>
          </div>
          <div class="tutor-log" id="tutorLog" aria-live="polite">
            <div class="tutor-welcome"><strong>把不懂的地方交给我。</strong><p>我会结合当前练习解释词汇、语法和自然表达。你也可以直接输入问题，连续追问。</p></div>
          </div>
          <div class="tutor-composer">
            <textarea id="tutorInput" rows="3" maxlength="1500" placeholder="输入问题，或粘贴一句想分析的英文…"></textarea>
            <div class="tutor-compose-bottom"><span>连续追问 · Ctrl + Enter 发送</span><button class="btn primary" id="tutorSend" type="button">发送问题</button></div>
            <div class="error hidden" id="tutorError"></div>
          </div>
        </aside>
      </div>

      <section class="below">
        <div class="section-card current-phrases"><div class="section-card-heading"><h3>本次实用表达</h3><span class="count-pill" id="phraseCount"></span></div><div class="phrase-list" id="phraseList"><span class="muted">对话中出现的实用短语会整理在这里。</span></div></div>
      </section>
    </section>
  </main>
</template>
