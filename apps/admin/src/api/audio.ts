import type { UpdateAdminAudioInput } from '@iaxweb/contracts'
import { adminAudioDisconnectSchema, adminAudioNodeSchema, adminAudioPageSchema, updateAdminAudioSchema } from '@iaxweb/contracts'
import { parseInput, requestJson } from './client'

export const audioApi = {
  list(signal?: AbortSignal) {
    return requestJson('/api/admin/audio', adminAudioPageSchema, { signal })
  },
  disconnect(nodeId: string, signal?: AbortSignal) {
    return requestJson(`/api/admin/audio/${encodeURIComponent(nodeId)}/disconnect`, adminAudioDisconnectSchema, {
      method: 'POST',
      signal,
    })
  },
  disconnectClient(nodeId: string, clientId: string, signal?: AbortSignal) {
    return requestJson(`/api/admin/audio/${encodeURIComponent(nodeId)}/clients/${encodeURIComponent(clientId)}/disconnect`, adminAudioDisconnectSchema, {
      method: 'POST',
      signal,
    })
  },
  update(nodeId: string, input: UpdateAdminAudioInput, signal?: AbortSignal) {
    return requestJson(`/api/admin/audio/${encodeURIComponent(nodeId)}`, adminAudioNodeSchema, {
      method: 'PATCH',
      body: parseInput(updateAdminAudioSchema, input, '请选择要调整的音频开关'),
      signal,
    })
  },
}
