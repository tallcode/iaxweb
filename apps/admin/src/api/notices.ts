import type { AdminNoticesPage } from '@iaxweb/contracts'
import { adminNoticesPageSchema } from '@iaxweb/contracts'
import { requestJson } from './client'

export const noticesApi = {
  list(signal: AbortSignal) {
    return requestJson('/api/admin/notices', adminNoticesPageSchema, { signal })
  },
  save(page: AdminNoticesPage, signal: AbortSignal) {
    return requestJson('/api/admin/notices', adminNoticesPageSchema, { method: 'PUT', body: page, signal })
  },
}
