import { reactive } from 'vue'

export const practiceTopics = [
  { icon: '☕', name: '日常生活', description: '购物、点餐、租房、问路等生活交流' },
  { icon: '💼', name: '工作求职', description: '求职面试、职场沟通、工作交流' },
  { icon: '✈️', name: '旅行出行', description: '机场、酒店、交通和旅游场景' },
  { icon: '💬', name: '社交交流', description: '朋友聊天、闲聊和表达观点' },
  { icon: '✎', name: '自由主题', description: '自定义任何想练习的内容' }
]

export const practiceState = reactive({
  selectedTopic: '日常生活',
  level: 'intermediate',
  mode: 'guided',
  customTopic: '',
  loading: false,
  error: ''
})

export function selectPracticeTopic(name) {
  practiceState.selectedTopic = name
  practiceState.error = ''
}

export async function launchPractice() {
  if (practiceState.loading) return
  const detail = practiceState.customTopic.trim()
  if (practiceState.selectedTopic === '自由主题' && !detail) {
    practiceState.error = '请描述你想练习的具体场景。'
    return
  }

  const topic = practiceState.selectedTopic === '自由主题'
    ? detail
    : detail
      ? `${practiceState.selectedTopic}。具体练习场景：${detail}`
      : practiceState.selectedTopic

  const config = {
    topic,
    topicCategory: practiceState.selectedTopic,
    level: practiceState.level,
    mode: practiceState.mode,
    customTopic: detail
  }

  if (typeof window.SpeakMateStart !== 'function') {
    practiceState.error = '练习模块尚未完成初始化，请刷新页面后重试。'
    return
  }

  practiceState.loading = true
  practiceState.error = ''
  try {
    await window.SpeakMateStart(config)
  } catch (error) {
    practiceState.error = error?.message || '创建练习场景失败，请重试。'
  } finally {
    practiceState.loading = false
  }
}
