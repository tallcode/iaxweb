// @vitest-environment jsdom
import type { AdminAudioClient } from '@iaxweb/contracts'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, expect, it } from 'vitest'
import AudioClientList from '../src/components/AudioClientList.vue'

enableAutoUnmount(afterEach)

it('distinguishes valid and invalid connections sharing an IP and disconnects only the selected client', async () => {
  const client = { ip: '192.0.2.1', nodeId: '1900', durationMs: 12000 }
  const clients: AdminAudioClient[] = [
    { ...client, id: 'a', valid: true },
    { ...client, id: 'b', valid: false },
  ]
  const wrapper = mount(AudioClientList, {
    props: {
      clients,
      nodes: [{ id: '1900', name: '测试节点', audioConfigured: true, audioEnabled: true, aiConfigured: false, aiEnabled: false, connected: true }],
      receivedAt: performance.now(),
      loading: false,
      disabled: false,
    },
  })

  expect(wrapper.text()).toContain('2 个连接')
  expect(wrapper.text()).toContain('1 个无效')
  const rows = wrapper.findAll('tbody tr')
  expect(rows[0].text()).toContain('有效')
  expect(rows[1].text()).toContain('无效')
  expect(wrapper.text()).not.toContain('Ticket')
  expect(rows[1].get('button').attributes('aria-label')).toContain('无效')
  await rows[1].get('button').trigger('click')
  expect(wrapper.emitted('disconnect')).toEqual([[clients[1]]])

  await wrapper.setProps({ clients: [clients[0]] })
  expect(wrapper.text()).toContain('1 个连接')
  expect(wrapper.text()).not.toContain('无效')
})
