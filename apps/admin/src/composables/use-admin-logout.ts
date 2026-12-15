import { readonly, ref } from 'vue'
import { useRouter } from 'vue-router'
import { adminSession } from '../admin-session'
import { apiErrorMessage } from '../api/client'
import { sessionApi } from '../api/session'

interface AdminLogoutOptions {
  canLogout?: () => boolean
  beforeLogout: () => void
  onLoggedOut?: () => void
  onError: (message: string) => void
}

export function useAdminLogout(options: AdminLogoutOptions) {
  const router = useRouter()
  const loggingOut = ref(false)

  async function logout(): Promise<void> {
    if (loggingOut.value || options.canLogout?.() === false)
      return
    loggingOut.value = true
    try {
      options.beforeLogout()
      await sessionApi.logout()
      adminSession.value = null
      options.onLoggedOut?.()
      await router.replace('/')
    }
    catch (error) {
      options.onError(apiErrorMessage(error, '注销失败，请重试'))
    }
    finally {
      loggingOut.value = false
    }
  }

  return { loggingOut: readonly(loggingOut), logout }
}
