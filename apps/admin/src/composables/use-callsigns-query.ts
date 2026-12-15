import type { AdminCallsignSort, AdminCallsignsPage } from '@iaxweb/contracts'
import { adminCallsignSortSchema } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { callsignsApi } from '../api/callsigns'
import { ApiError, apiErrorMessage } from '../api/client'

const defaultSort = 'lastSeenAt'

export function useCallsignsQuery(canLoad: () => boolean) {
  const router = useRouter()
  const route = useRoute()
  const page = shallowRef<AdminCallsignsPage>()
  const pageInput = ref('1')
  const status = ref('')
  const loading = ref(false)
  const requestedPage = computed(() => {
    const value = typeof route.query.page === 'string' ? Number(route.query.page) : NaN
    return Number.isSafeInteger(value) && value > 0 ? value : 1
  })
  const requestedSort = computed(() => adminCallsignSortSchema.safeParse(route.query.sort).data ?? defaultSort)
  const appliedSort = ref(requestedSort.value)
  const currentPage = computed(() => page.value?.page ?? 1)
  const pageCount = computed(() => page.value ? Math.max(1, Math.ceil(page.value.total / page.value.pageSize)) : 1)
  let request: AbortController | undefined

  onMounted(reload)
  watch([requestedPage, requestedSort], reload)
  onBeforeUnmount(cancelLoad)

  function cancelLoad(): void {
    request?.abort()
  }

  async function reload(): Promise<void> {
    if (!canLoad())
      return
    cancelLoad()
    const pageNumber = requestedPage.value
    const sort = requestedSort.value
    loading.value = true
    status.value = ''
    const activeRequest = new AbortController()
    request = activeRequest
    try {
      const result = await callsignsApi.list(pageNumber, sort, activeRequest.signal)
      if (activeRequest.signal.aborted)
        return
      const changedView = page.value !== undefined && (result.page !== currentPage.value || sort !== appliedSort.value)
      page.value = result
      appliedSort.value = sort
      pageInput.value = String(result.page)
      if (changedView)
        window.scrollTo({ top: 0 })
    }
    catch (error) {
      if (activeRequest.signal.aborted)
        return
      pageInput.value = String(currentPage.value)
      if (error instanceof ApiError && error.status === 401)
        await router.replace('/')
      else
        status.value = apiErrorMessage(error, '加载呼号失败，请重试')
    }
    finally {
      if (request === activeRequest) {
        loading.value = false
        request = undefined
      }
    }
  }

  function changeSort(sort: AdminCallsignSort): void {
    if (sort === requestedSort.value) {
      if (sort !== appliedSort.value)
        void reload()
      return
    }
    void router.push({ query: { ...route.query, page: undefined, sort: sort === defaultSort ? undefined : sort } })
  }

  function changePage(pageNumber: number): void {
    const target = Math.min(Math.max(pageNumber, 1), pageCount.value)
    if (target === currentPage.value) {
      pageInput.value = String(currentPage.value)
      return
    }
    if (target === requestedPage.value)
      void reload()
    else
      void router.push({ query: { ...route.query, page: target === 1 ? undefined : String(target) } })
  }

  function goToPage(): void {
    const target = Number(pageInput.value)
    if (Number.isSafeInteger(target))
      changePage(target)
    else
      pageInput.value = String(currentPage.value)
  }

  return { page, pageInput, currentPage, pageCount, appliedSort, loading, status, reload, cancelLoad, changeSort, changePage, goToPage }
}
