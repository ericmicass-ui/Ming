<script setup>
import { computed, nextTick, ref } from 'vue'
import { duePhrases, gradePhrase } from '../../stores/library'

// `back` is an optional function that returns to the dialog the review was opened from.
defineProps({ back: { type: Function, default: null } })

const legacy = () => window.SpeakMateLegacy
const revealed = ref(false)
const rememberedBtn = ref(null)
const due = computed(() => duePhrases())
const item = computed(() => due.value[0])
// A phrase without a Chinese prompt has nothing to reveal: the answer is shown straight away.
const shown = computed(() => !!item.value && (!item.value.zh || revealed.value))

function reveal() {
  revealed.value = true
  nextTick(() => rememberedBtn.value?.focus())
}
function grade(remembered) {
  gradePhrase(item.value, remembered)
  revealed.value = false
}
</script>

<template>
  <div v-if="back" style="margin-bottom: 10px">
    <button type="button" class="btn subtle modal-back" @click="back()">← 返回我的收藏</button>
  </div>
  <p v-if="!item">今天没有待复习的短语。</p>
  <template v-else>
    <p class="muted">还剩 {{ due.length }} 条</p>
    <div class="library-item">
      <div style="flex: 1">
        <div class="library-zh">{{ item.zh ? '这句话用英语怎么说？ ' + item.zh : '先试着大声说一遍，再判断自己记住了没有。' }}</div>
        <div v-show="shown" class="library-en">{{ item.en }}</div>
      </div>
      <div class="library-actions">
        <button v-if="item.zh && !revealed" type="button" class="btn primary" @click="reveal">显示英文答案</button>
        <button v-show="shown" ref="rememberedBtn" type="button" class="btn subtle" @click="grade(true)">记住了</button>
        <button v-show="shown" type="button" class="btn" @click="grade(false)">没记住（明天再来）</button>
      </div>
    </div>
  </template>
</template>
