import type { AdminRole, AdminSession } from '@iaxweb/contracts'
import { MANAGED_USERNAME_HINT, managedUsernameSchema } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { adminSession as currentUser } from '../admin-session'
import { ApiError, apiErrorMessage } from '../api/client'
import { usersApi } from '../api/users'
import { useAdminLogout } from './use-admin-logout'

export interface UserDraft {
  username: string
  password: string
  role: AdminRole
}

export function useUsersPage() {
  const router = useRouter()
  const users = ref<AdminSession[]>([])
  const search = ref('')
  const status = ref('')
  const loading = ref(false)
  const saving = ref(false)
  const editorError = ref('')
  const deleteError = ref('')
  let request: AbortController | undefined
  const { loggingOut, logout } = useAdminLogout({
    canLogout: () => !saving.value,
    beforeLogout: () => request?.abort(),
    onLoggedOut: () => users.value = [],
    onError: message => status.value = message,
  })

  const filteredUsers = computed(() => {
    const keyword = search.value.trim().toLocaleLowerCase()
    return users.value.filter(user => !keyword || user.username.toLocaleLowerCase().includes(keyword))
  })

  onMounted(() => void loadUsers())
  onBeforeUnmount(() => request?.abort())

  async function handleAccessError(error: unknown): Promise<boolean> {
    if (!(error instanceof ApiError))
      return false
    if (error.status === 401) {
      await router.replace('/')
      return true
    }
    if (error.status === 403) {
      await router.replace('/records')
      return true
    }
    return false
  }

  async function loadUsers(): Promise<void> {
    request?.abort()
    const activeRequest = new AbortController()
    request = activeRequest
    loading.value = true
    status.value = ''
    try {
      const page = await usersApi.list(activeRequest.signal)
      if (!activeRequest.signal.aborted)
        users.value = page.items
    }
    catch (error) {
      if (!activeRequest.signal.aborted && !await handleAccessError(error))
        status.value = apiErrorMessage(error, '加载用户失败，请重试')
    }
    finally {
      if (request === activeRequest) {
        loading.value = false
        request = undefined
      }
    }
  }

  async function saveUser(originalName: string | null, draft: UserDraft, close: () => void): Promise<void> {
    if (saving.value)
      return
    const username = draft.username.trim()
    if (username !== originalName && !managedUsernameSchema.safeParse(username).success) {
      editorError.value = MANAGED_USERNAME_HINT
      return
    }
    saving.value = true
    editorError.value = ''
    const isCurrentUser = originalName !== null && originalName === currentUser.value?.username
    try {
      if (originalName === null) {
        await usersApi.create({ ...draft, username })
      }
      else {
        await usersApi.update(originalName, {
          role: draft.role,
          ...(username !== originalName ? { username } : {}),
          ...(draft.password ? { password: draft.password } : {}),
        })
      }
      if (isCurrentUser && (username !== originalName || draft.password)) {
        close()
        await router.replace('/')
        return
      }
      if (isCurrentUser && draft.role !== 'admin') {
        close()
        await router.replace('/records')
        return
      }
      await loadUsers()
      close()
    }
    catch (error) {
      if (!await handleAccessError(error))
        editorError.value = apiErrorMessage(error, '保存用户失败，请重试')
    }
    finally {
      saving.value = false
    }
  }

  async function deleteUser(username: string, close: () => void): Promise<void> {
    if (saving.value)
      return
    saving.value = true
    deleteError.value = ''
    try {
      await usersApi.delete(username)
      if (username === currentUser.value?.username) {
        close()
        await router.replace('/')
        return
      }
      await loadUsers()
      close()
    }
    catch (error) {
      if (!await handleAccessError(error))
        deleteError.value = apiErrorMessage(error, '删除用户失败，请重试')
    }
    finally {
      saving.value = false
    }
  }

  return { currentUser, filteredUsers, search, status, loading, saving, loggingOut, editorError, deleteError, logout, saveUser, deleteUser }
}
