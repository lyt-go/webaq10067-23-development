import { createRouter, createWebHistory } from 'vue-router'

import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'
import ChecklistView from '@/views/ChecklistView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    // 捆包检查清单 / 批量浏览器复验（静态路由优先于 :moduleKey 兜底）
    { path: '/checklist', name: 'checklist', component: ChecklistView },
    { path: '/reverify', redirect: '/checklist' },
    { path: '/bundle-checklist', redirect: '/checklist' },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
