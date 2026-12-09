import { computed, defineComponent, h, ref } from 'vue'

// 轻量路由：看板只有「概览 + 各业务模块」两种页面，用 history + hashchange 自行解析，
// 不引入完整的路由库。首屏只需要 Vue 运行时，包含 450 条白名单时脚本体积仍可控。
const NAV_ITEMS = [
  { label: '运营概览', path: '/' },
  { label: '拦截规则', path: '/filtr' },
  { label: '跨域白名单', path: '/domain' },
  { label: '脚本标签', path: '/script' },
  { label: 'CSP策略', path: '/csp' },
  { label: '违规事件', path: '/violation' },
  { label: '注入检测', path: '/inject' },
  { label: '沙箱隔离', path: '/sandbox' },
  { label: '内嵌框架', path: '/iframe' },
  { label: 'Cookie策略', path: '/cookie' },
  { label: '重定向链', path: '/redirect' },
  { label: '表单提交', path: '/form' },
  { label: '存储审计', path: '/storage' },
  { label: 'Worker审查', path: '/worker' },
  { label: 'eval追踪', path: '/eval' },
  { label: '导航策略', path: '/nav' },
  { label: '协议检查', path: '/protoc' },
  { label: '资源哈希', path: '/hash' },
  { label: '污点汇集', path: '/sink' },
]

function initialPath(): string {
  // 支持静态托管下的 /index.html#/domain 形式；普通路径继续走 history。
  if (window.location.hash.startsWith('#/')) return window.location.hash.slice(1).replace(/\/+$/, '') || '/'
  const pathname = window.location.pathname.replace(/\/+$/, '')
  if (pathname === '/index.html' || pathname === '/index.htm') return '/'
  return pathname || '/'
}

export const path = ref(initialPath())
export const currentModule = computed(() => {
  const match = path.value.match(/^\/([a-z]+)$/)
  return match && match[1] !== undefined ? match[1] : ''
})

function applyPath(next: string) {
  const clean = next.replace(/\/+$/, '') || '/'
  path.value = clean
}

window.addEventListener('popstate', () => applyPath(window.location.pathname))
window.addEventListener('hashchange', () => {
  if (window.location.hash.startsWith('#/')) {
    const next = window.location.hash.slice(1)
    window.history.replaceState(null, '', next)
    applyPath(next)
  }
})

/** 供模板里使用的跳转组件：保留真实链接语义，同时维护当前路径。 */
export const RouterLink = defineComponent({
  props: { to: { type: String, required: true } },
  setup(props, { slots }) {
    return () =>
      h(
        'a',
        {
          href: window.location.hash.startsWith('#/') ? `#${props.to}` : props.to,
          onClick: (event: MouseEvent) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
            event.preventDefault()
            const hashMode = window.location.hash.startsWith('#/')
            const next = hashMode ? `#${props.to}` : props.to
            window.history.pushState(null, '', next)
            applyPath(props.to)
          },
        },
        slots.default ? slots.default() : props.to,
      )
  },
})


export const NAV = NAV_ITEMS
export function isModuleKey(key: string): boolean {
  return key !== '' && NAV_ITEMS.some((item) => item.path === '/' + key)
}

