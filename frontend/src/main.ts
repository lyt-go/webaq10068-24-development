import { createApp } from 'vue'

import App from './App.vue'
import { ensureSeeded } from './data/local-store'
import './styles/global.css'

const app = createApp(App)
app.mount('#app')

// 首次打开才有示例数据可播种：数据已存在时这里立即返回，不拖慢首屏。
// 播种完成后通知当前页面重新读取，避免首屏停在空列表上。
void ensureSeeded().then(() => {
  window.dispatchEvent(new CustomEvent('script-guard-desk:seeded'))
})
