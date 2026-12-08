import type { AdminCallsignSort } from '@iaxweb/contracts'
import { adminCallsignsPageSchema } from '@iaxweb/contracts'
import { requestJson } from './client'

export const callsignsApi = {
  list(page: number, sort: AdminCallsignSort, signal?: AbortSignal) {
    const search = new URLSearchParams({ page: String(page), sort })
    return requestJson(`/api/admin/callsigns?${search}`, adminCallsignsPageSchema, { signal })
  },
}
