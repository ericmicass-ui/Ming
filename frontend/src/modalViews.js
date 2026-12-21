import { createApp } from 'vue'
import HistoryView from './components/modal/HistoryView.vue'
import LibraryView from './components/modal/LibraryView.vue'
import ReviewView from './components/modal/ReviewView.vue'

// Dialog contents that are Vue components. The dialog shell itself (title, focus trap, open/close, the
// "which dialog is current" token) stays in the practice controller; it mounts a view into #modalBody
// and calls the returned function to unmount it before the next dialog takes over.
const views = { history: HistoryView, library: LibraryView, review: ReviewView }

export function mountView(name, el, props = {}) {
  const component = views[name]
  if (!component) throw new Error(`未知的弹窗视图：${name}`)
  const app = createApp(component, props)
  app.mount(el)
  return () => app.unmount()
}
