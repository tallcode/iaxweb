import { adminCallsignsPageSchema } from '@iaxweb/contracts'
import { requestJson } from './client'

export const callsignsApi = {
  list(page: number, signal?: AbortSignal) {
    const search = new URLSearchParams({ page: String(page) })
    return requestJson(`/api/admin/callsigns?${search}`, adminCallsignsPageSchema, { signal })
  },
}
