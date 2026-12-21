import { reactive } from 'vue'

export const chatState = reactive({
  messages: [],
  active: false,
  busy: false,
  loadingText: 'AI 正在思考…',
  error: '',
  answer: ''
})

export function resetChat() {
  chatState.messages = []
  chatState.active = true
  chatState.error = ''
  chatState.answer = ''
}

export function appendChatMessage(message) {
  chatState.messages.push({ ...message, id: `${Date.now()}-${chatState.messages.length}` })
}

export function setChatBusy(value, label) {
  chatState.busy = Boolean(value)
  if (label) chatState.loadingText = label
}

export function setChatError(message = '') {
  chatState.error = message || ''
}
