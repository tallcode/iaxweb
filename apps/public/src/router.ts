import { REPEATER_PAGE_TITLE } from '@iaxweb/contracts'
import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { alias: '/', component: () => import('./pages/TopologyPage.vue'), meta: { title: '浙江业余无线电中继台实时状态与在线收听' }, path: '/topology' },
    { component: () => import('./pages/MapPage.vue'), meta: { title: '浙江业余无线电中继台地图与覆盖预测' }, path: '/map' },
    { component: () => import('./pages/StatsPage.vue'), meta: { title: '浙江业余无线电中继台通联统计' }, name: 'stats', path: '/stats' },
    { component: () => import('./pages/RepeatersPage.vue'), meta: { title: REPEATER_PAGE_TITLE }, name: 'repeaters', path: '/repeaters' },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (to.name === 'repeaters' || from.name === 'repeaters')
      return savedPosition ?? { top: 0 }
  },
})

router.afterEach((to, _from, failure) => {
  if (!failure && typeof to.meta.title === 'string')
    document.title = to.meta.title
})
