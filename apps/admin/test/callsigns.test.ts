// @vitest-environment jsdom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { adminSession } from '../src/admin-session'
import { router as adminRouter } from '../src/router'

enableAutoUnmount(afterEach)
beforeEach(() => {
  adminSession.value = { role: 'admin', username: 'admin' }
  vi.stubGlobal('scrollTo', vi.fn())
})
afterEach(() => {
  adminSession.value = null
  vi.unstubAllGlobals()
})

async function openCallsigns(path = '/callsigns') {
  const router = createRouter({ history: createMemoryHistory('/admin/'), routes: adminRouter.options.routes })
  await router.push(path)
  const wrapper = mount(RouterView, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

function pageResponse(page: number): Response {
  return Response.json({ page, pageSize: 50, items: [], total: 51 })
}

it('uses the active route and session role to show other permitted admin pages', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(pageResponse(1)))
  const { wrapper } = await openCallsigns('/callsigns/')
  const links = () => wrapper.findAll('header nav a').map(link => link.text())
  expect(wrapper.get('h1').text()).toBe('呼号管理')
  expect(links()).toEqual(['记录管理', '用户管理', '音频管理', '公告管理'])

  adminSession.value = { role: 'viewer', username: 'guest' }
  await nextTick()
  expect(links()).toEqual(['记录管理'])
  expect(wrapper.get('[aria-label="当前用户"]').text()).toBe('guest')
})

it('opens the mobile menu with permitted pages and preserves filters when reselecting the current page', async () => {
  const screen = Object.assign(new EventTarget(), { matches: true })
  vi.stubGlobal('matchMedia', () => screen)
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(pageResponse(2)))
  const { wrapper, router } = await openCallsigns('/callsigns?page=2&sort=voicedMs')
  const trigger = wrapper.get('header button[aria-controls="admin-navigation"]')
  const nav = wrapper.get('#admin-navigation')
  expect(trigger.attributes('aria-expanded')).toBe('false')
  expect(nav.isVisible()).toBe(false)

  await trigger.trigger('click')
  expect(trigger.attributes('aria-expanded')).toBe('true')
  expect(nav.isVisible()).toBe(true)
  expect(nav.findAll('a')).toHaveLength(5)
  const current = nav.get('a[aria-current="page"]')
  expect(current.text()).toBe('呼号管理')
  await current.trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ page: '2', sort: 'voicedMs' })
  expect(nav.isVisible()).toBe(false)

  adminSession.value = { role: 'viewer', username: 'guest' }
  await trigger.trigger('click')
  expect(nav.findAll('a').map(link => link.text())).toEqual(['记录管理', '呼号管理'])
  await trigger.trigger('keydown', { key: 'Escape' })
  expect(nav.isVisible()).toBe(false)

  await trigger.trigger('click')
  screen.dispatchEvent(Object.assign(new Event('change'), { matches: false }))
  await nextTick()
  expect(wrapper.find('header h1 button').exists()).toBe(false)
  expect(nav.findAll('a').map(link => link.text())).toEqual(['记录管理'])
})

it('restores page and sort from the route, resets page on sorting and keeps the sort when paging', async () => {
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(pageResponse(2))
    .mockResolvedValueOnce(pageResponse(1))
    .mockResolvedValueOnce(pageResponse(2))
  vi.stubGlobal('fetch', fetchMock)
  const { wrapper, router } = await openCallsigns('/callsigns?page=2&sort=voicedMs')
  expect(wrapper.get('th[aria-sort="descending"]').text()).toContain('语音总时长')

  await wrapper.get('button[aria-label="按识别次数降序排序"]').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ sort: 'recognitionCount' })
  expect(wrapper.get('th[aria-sort="descending"]').text()).toContain('识别次数')

  await wrapper.get('nav[aria-label="分页"] > button:last-child').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query).toEqual({ page: '2', sort: 'recognitionCount' })
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    '/api/admin/callsigns?page=2&sort=voicedMs',
    '/api/admin/callsigns?page=1&sort=recognitionCount',
    '/api/admin/callsigns?page=2&sort=recognitionCount',
  ])
})

it('aborts the pending callsign request on logout and ignores a late response after logout fails', async () => {
  let resolvePage!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => {
    resolvePage = resolve
  })
  const fetchMock = vi.fn().mockReturnValueOnce(pending).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetchMock)
  const { wrapper, router } = await openCallsigns()
  await wrapper.get('header button').trigger('click')
  await flushPromises()
  expect(fetchMock.mock.calls[0]?.[1].signal.aborted).toBe(true)
  resolvePage(pageResponse(1))
  await flushPromises()
  expect(wrapper.get('[role="alert"]').text()).toContain('注销失败')
  expect(wrapper.find('table').exists()).toBe(false)
  expect(adminSession.value?.username).toBe('admin')

  await wrapper.get('header button').trigger('click')
  await flushPromises()
  expect(adminSession.value).toBeNull()
  expect(router.currentRoute.value.path).toBe('/')
})
