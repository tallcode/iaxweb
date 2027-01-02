// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { afterEach, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import App from '../src/App.vue'
import MapPage from '../src/pages/MapPage.vue'
import TopologyPage from '../src/pages/TopologyPage.vue'
import { useStatusStore } from '../src/stores/status-store'

vi.mock('../src/composables/use-transmission-favicon', () => ({ useTransmissionFavicon() {} }))
vi.mock('../src/services/topology-layout')

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['/', '/map'])('shows navigation and handles a late first snapshot on %s', async (path) => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('fetch', async () => Response.json({
    features: [{
      properties: { name: '测试区域', gb: '330100' },
      geometry: { type: 'Polygon', coordinates: [[[120, 30], [121, 30], [121, 31], [120, 30]]] },
    }],
  }))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/topology', alias: '/', component: TopologyPage },
      { path: '/map', component: MapPage },
      { path: '/stats', component: { render: () => null } },
    ],
  })
  await router.push(path)
  const pinia = createPinia()
  const status = useStatusStore(pinia)
  vi.spyOn(status, 'startStatusStream').mockImplementation(() => {})
  const wrapper = mount(App, { global: { plugins: [pinia, router] } })
  try {
    await flushPromises()
    expect(wrapper.get('nav a[href="/map"]').isVisible()).toBe(true)
    expect(wrapper.find('.header-summary').exists()).toBe(false)
    expect(wrapper.get('main [role="status"]').text()).toContain('正在连接')
    if (path === '/map')
      expect(wrapper.get('.county-shape').isVisible()).toBe(true)
    status.connectionState = 'reconnecting'
    await nextTick()
    expect(wrapper.get('main [role="status"]').text()).toContain('正在重连')
    status.connectionState = 'invalid-data'
    await nextTick()
    expect(wrapper.get('main [role="status"]').text()).toContain('数据异常')
    status.$patch({
      connectionState: 'ready',
      hasInitialSnapshot: true,
      statusSnapshot: { 1901: { NAME: ' br5Ai ', TYPE: 'REPEATER', TEMPORARY: true, GB: '330100', ONLINE: true, TX_SOURCE: 'local' } },
    })
    await nextTick()
    expect(wrapper.find('main [role="status"]').exists()).toBe(false)
    expect(wrapper.get('.header-summary .dot.local').attributes('title')).toBe('BR5AI · 本地发射')
    expect(wrapper.find(path === '/map' ? '.repeater-marker' : '.node').exists()).toBe(true)
    if (path === '/map')
      expect(wrapper.findAll('.map-coverage-buttons button').map(button => button.text())).toEqual(['BR5AI'])
    status.statusSnapshot = {}
    await nextTick()
    expect(wrapper.find('.header-summary').exists()).toBe(false)
    expect(wrapper.find('.map-coverage-buttons').exists()).toBe(false)
    if (path === '/')
      expect(wrapper.get('main [role="status"]').text()).toBe('暂无节点数据')
  }
  finally {
    wrapper.unmount()
  }
})
