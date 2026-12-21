<script setup>
import { practiceState } from '../../stores/practice'

const levels = [
  { value: 'beginner', label: '初级' },
  { value: 'intermediate', label: '中级' },
  { value: 'advanced', label: '高级' }
]
</script>

<template>
  <div class="field">
    <label for="vueCustomTopic">描述具体场景 <span class="optional">可补充细节</span></label>
    <textarea
      id="vueCustomTopic"
      v-model="practiceState.customTopic"
      rows="3"
      maxlength="500"
      placeholder="例如：我刚到澳大利亚，想去一家咖啡馆询问是否招聘兼职，练习和店长的对话。"
    />
    <p class="field-note">可以用中文或英文描述。AI 会根据你的描述理解角色、目标和交流场景。</p>
  </div>

  <div class="form-row">
    <div class="field">
      <label>英语难度</label>
      <div class="segmented" id="levels">
        <button
          v-for="item in levels"
          :key="item.value"
          type="button"
          :data-value="item.value"
          :class="{ active: practiceState.level === item.value }"
          :aria-pressed="practiceState.level === item.value"
          @click="practiceState.level = item.value"
        >{{ item.label }}</button>
      </div>
      <div class="level-caption"><span>A2</span><span>B1</span><span>B2</span></div>
    </div>
    <div class="field">
      <label for="mode">练习模式</label>
      <select id="mode" v-model="practiceState.mode" class="select">
        <option value="guided">中文辅助</option>
        <option value="immersion">英文沉浸</option>
        <option value="interview">面试练习</option>
      </select>
      <p class="field-note">模式会影响 AI 的语言和互动方式。</p>
    </div>
  </div>
</template>
