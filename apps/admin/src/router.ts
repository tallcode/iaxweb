import { createRouter, createWebHistory } from 'vue-router'
import { refreshAdminSession } from './admin-session'
import AudioPage from './pages/AudioPage.vue'
import CallsignsPage from './pages/CallsignsPage.vue'
import LoginPage from './pages/LoginPage.vue'
import NoticesPage from './pages/NoticesPage.vue'
import RecordsPage from './pages/RecordsPage.vue'
import UsersPage from './pages/UsersPage.vue'

export const router = createRouter({
  history: createWebHistory('/admin/'),
  routes: [
    {
      component: LoginPage,
      meta: { title: '管理登录' },
      path: '/',
      props: route => ({ redirect: loginDestination(route.query.redirect) }),
    },
    {
      component: RecordsPage,
      meta: { requiresAuth: true, title: '记录管理' },
      path: '/records',
      props: route => ({ initialCallsign: typeof route.query.callsign === 'string' ? route.query.callsign : '' }),
    },
    { component: CallsignsPage, meta: { requiresAuth: true, title: '呼号管理' }, path: '/callsigns' },
    { component: UsersPage, meta: { requiresAuth: true, requiresAdmin: true, title: '用户管理' }, path: '/users' },
    { component: AudioPage, meta: { requiresAuth: true, requiresAdmin: true, title: '音频管理' }, path: '/audio' },
    { component: NoticesPage, meta: { requiresAuth: true, requiresAdmin: true, title: '公告管理' }, path: '/notices' },
  ],
})

function loginDestination(redirect: unknown): string {
  if (typeof redirect === 'string' && redirect.startsWith('/') && !redirect.startsWith('//')) {
    const target = router.resolve(redirect)
    if (target.meta.requiresAuth)
      return target.fullPath
  }
  return '/records'
}

router.beforeEach(async (to) => {
  try {
    const user = await refreshAdminSession()
    const authenticated = user !== null

    if (to.meta.requiresAuth && !authenticated)
      return { path: '/', query: { redirect: to.fullPath } }
    if (to.meta.requiresAdmin && authenticated && user.role !== 'admin')
      return { path: '/records' }
    if (to.path === '/' && authenticated)
      return loginDestination(to.query.redirect)
  }
  catch {
    if (to.meta.requiresAuth)
      return { path: '/', query: { redirect: to.fullPath } }
  }
})

router.afterEach((to) => {
  document.title = typeof to.meta.title === 'string' ? to.meta.title : '记录管理'
})
