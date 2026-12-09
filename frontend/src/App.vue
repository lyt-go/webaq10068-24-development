<template>
  <div class="app-shell">
    <aside class="app-side">
      <h1 class="app-title">脚本拦截看板</h1>
      <nav class="nav-list">
        <RouterLink
          v-for="item in navItems"
          :key="item.path"
          :to="item.path"
          :class="['nav-item', item.path === activePath ? 'router-link-active' : '']"
        >
          {{ item.label }}
        </RouterLink>
      </nav>
    </aside>
    <main class="app-main">
      <header class="app-head">
        <span class="head-desc">登记跨域脚本拦截规则，核对启用前后的请求过滤及安全风险处置。</span>
      </header>
      <component :is="currentView" v-if="currentView" />
      <Overview v-else />
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, h } from 'vue'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import { NAV, RouterLink, currentModule, isModuleKey } from './router'

const navItems = NAV
const activePath = computed(() => (currentModule.value ? '/' + currentModule.value : '/'))

// 工作台以模块名作为 key，切模块时重建页面，避免沿用上一模块的筛选与弹窗状态。
const currentView = computed(() => {
  const key = currentModule.value
  return isModuleKey(key) ? h(WorkbenchView, { moduleKey: key, key }) : null
})
</script>
