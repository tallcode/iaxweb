<script setup lang="ts">
import type { AdminCallsignsPage } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { adminSession } from '../admin-session'
import { callsignsApi } from '../api/callsigns'
import { ApiError, apiErrorMessage } from '../api/client'
import { sessionApi } from '../api/session'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import AdminPagination from '../components/AdminPagination.vue'
import { formatRecordTime } from '../utils/records-format'

const router = useRouter()
const route = useRoute()
const page = shallowRef<AdminCallsignsPage>()
const pageInput = ref('1')
const status = ref('')
const loading = ref(false)
const loggingOut = ref(false)
const numberFormat = new Intl.NumberFormat('zh-CN')
const requestedPage = computed(() => {
  const value = typeof route.query.page === 'string' ? Number(route.query.page) : NaN
  return Number.isSafeInteger(value) && value > 0 ? value : 1
})
const currentPage = computed(() => page.value?.page ?? 1)
const pageCount = computed(() => page.value ? Math.max(1, Math.ceil(page.value.total / page.value.pageSize)) : 1)
let request: AbortController | undefined

watch(requestedPage, pageNumber => void load(pageNumber), { immediate: true })
onBeforeUnmount(() => request?.abort())

async function load(pageNumber: number): Promise<void> {
  if (loggingOut.value)
    return
  request?.abort()
  loading.value = true
  status.value = ''
  const activeRequest = new AbortController()
  request = activeRequest
  try {
    const result = await callsignsApi.list(pageNumber, activeRequest.signal)
    if (activeRequest.signal.aborted)
      return
    const changedPage = page.value !== undefined && result.page !== currentPage.value
    page.value = result
    pageInput.value = String(result.page)
    if (changedPage)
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

function changePage(pageNumber: number): void {
  const target = Math.min(Math.max(pageNumber, 1), pageCount.value)
  if (target === currentPage.value) {
    pageInput.value = String(currentPage.value)
    return
  }
  if (target === requestedPage.value)
    void load(target)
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

async function logout(): Promise<void> {
  if (loggingOut.value)
    return
  loggingOut.value = true
  request?.abort()
  try {
    await sessionApi.logout()
    adminSession.value = null
    await router.replace('/')
  }
  catch (error) {
    status.value = apiErrorMessage(error, '注销失败，请重试')
  }
  finally {
    loggingOut.value = false
  }
}

function formatDuration(durationMs: number): string {
  const tenths = Math.round(durationMs / 100)
  const hours = Math.floor(tenths / 36_000)
  const minutes = Math.floor(tenths / 600) % 60
  const seconds = (tenths % 600) / 10
  return `${hours ? `${hours}小时 ` : ''}${minutes ? `${minutes}分 ` : ''}${seconds}秒`
}
</script>

<template>
  <div class="min-h-dvh bg-slate-950 text-slate-100">
    <AdminPageHeader title="呼号管理" :username="adminSession?.username ?? ''" :logging-out="loggingOut" @logout="logout">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 sm:gap-x-4">
        <RouterLink to="/records" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
          记录管理
        </RouterLink>
        <template v-if="adminSession?.role === 'admin'">
          <RouterLink to="/users" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
            用户管理
          </RouterLink>
          <RouterLink to="/audio" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
            音频管理
          </RouterLink>
        </template>
      </div>
    </AdminPageHeader>
    <main :inert="loggingOut" class="mx-auto flex min-h-dvh w-full max-w-screen-2xl flex-col px-4 pt-20 sm:px-6 lg:px-8">
      <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
        <p class="text-sm text-slate-400" role="status">
          最近 3 个月<span v-if="page">共 {{ numberFormat.format(page.total) }} 个主叫呼号</span>
        </p>
        <button type="button" :disabled="loading || loggingOut" class="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50" @click="load(requestedPage)">
          {{ loading ? '加载中…' : '刷新列表' }}
        </button>
      </div>
      <p v-if="status" role="alert" class="mb-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-300">
        {{ status }}
      </p>
      <div class="flex-1">
        <div v-if="loading || page" class="overflow-clip rounded-xl border border-slate-800 bg-slate-900/70">
          <table aria-label="最近 3 个月的主叫呼号统计" :aria-busy="loading" class="w-full divide-y divide-slate-800 text-left text-xs sm:text-sm">
            <thead class="sticky top-16 z-10 bg-slate-900 text-xs text-slate-400">
              <tr>
                <th scope="col" class="px-2 py-3 sm:px-4">
                  主叫呼号
                </th>
                <th scope="col" title="每条记录计一次。优先采用人工填写的主叫呼号，未填写时采用 AI 识别的主叫呼号。" class="px-2 py-3 text-right sm:px-4">
                  识别次数
                </th>
                <th scope="col" title="通过记录管理的星标标注为已复核的记录数" class="px-2 py-3 text-right sm:px-4">
                  人工标注次数
                </th>
                <th scope="col" aria-sort="descending" class="px-2 py-3 sm:px-4">
                  最后出现 <span aria-hidden="true">↓</span>
                </th>
                <th scope="col" class="px-2 py-3 text-right sm:px-4">
                  语音总时长
                </th>
                <th scope="col" class="px-2 py-3 text-right sm:px-4">
                  操作
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/80 tabular-nums">
              <tr v-for="item in page?.items" :key="item.callsign" class="hover:bg-slate-800/40">
                <th scope="row" class="px-2 py-3 font-mono font-medium break-all text-slate-100 sm:px-4">
                  {{ item.callsign }}
                </th>
                <td class="px-2 py-3 text-right sm:px-4">
                  {{ numberFormat.format(item.recognitionCount) }}
                </td>
                <td class="px-2 py-3 text-right sm:px-4">
                  {{ numberFormat.format(item.reviewedCount) }}
                </td>
                <td class="px-2 py-3 text-slate-300 sm:px-4">
                  <time :datetime="item.lastSeenAt">{{ formatRecordTime(item.lastSeenAt) }}</time>
                </td>
                <td class="px-2 py-3 text-right sm:px-4">
                  {{ formatDuration(item.voicedMs) }}
                </td>
                <td class="px-2 py-3 text-right sm:px-4">
                  <RouterLink :to="{ path: '/records', query: { callsign: item.callsign } }" :aria-label="`查看记录：${item.callsign}`" class="whitespace-nowrap text-cyan-400 transition hover:text-cyan-300 hover:underline">
                    查看记录
                  </RouterLink>
                </td>
              </tr>
              <tr v-if="!page?.items.length">
                <td colspan="6" class="px-4 py-12 text-center text-sm text-slate-400">
                  {{ loading ? '正在加载主叫呼号…' : '最近 3 个月没有主叫呼号记录' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <AdminPagination v-if="page && page.total > 0" v-model:page-input="pageInput" :current-page="currentPage" :page-count="pageCount" :disabled="loading || loggingOut" @change-page="changePage" @go-to-page="goToPage" />
    </main>
  </div>
</template>
