<script setup lang="ts">
import type { AdminCallsignSort, AdminCallsignsPage, AdminCallsignSummary } from '@iaxweb/contracts'
import { adminCallsignSortSchema } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { adminSession } from '../admin-session'
import { callsignsApi } from '../api/callsigns'
import { ApiError, apiErrorMessage } from '../api/client'
import { sessionApi } from '../api/session'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import AdminPagination from '../components/AdminPagination.vue'
import { formatRecordTime } from '../utils/records-format'

const defaultSort = 'lastSeenAt'
const activityWeeks = ['最近 7 天', '7–14 天前', '14–21 天前', '21–28 天前']
const sortColumns: { key: AdminCallsignSort, label: string, hint?: string }[] = [
  { key: 'recognitionCount', label: '识别次数', hint: '每条记录计一次。优先采用人工填写的主叫呼号，未填写时采用 AI 识别的主叫呼号。' },
  { key: 'reviewedCount', label: '人工标注次数', hint: '通过记录管理的星标标注为已复核的记录数' },
  { key: 'lastSeenAt', label: '最后出现' },
  { key: 'voicedMs', label: '语音总时长' },
]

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
const requestedSort = computed(() => adminCallsignSortSchema.safeParse(route.query.sort).data ?? defaultSort)
const appliedSort = ref(requestedSort.value)
const currentPage = computed(() => page.value?.page ?? 1)
const pageCount = computed(() => page.value ? Math.max(1, Math.ceil(page.value.total / page.value.pageSize)) : 1)
let request: AbortController | undefined

watch([requestedPage, requestedSort], ([pageNumber, sort]) => void load(pageNumber, sort), { immediate: true })
onBeforeUnmount(() => request?.abort())

async function load(pageNumber: number, sort: AdminCallsignSort): Promise<void> {
  if (loggingOut.value)
    return
  request?.abort()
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
      void load(requestedPage.value, sort)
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
    void load(target, requestedSort.value)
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
  const totalSeconds = Math.round(durationMs / 1_000)
  const hours = Math.floor(totalSeconds / 3_600)
  const minutes = Math.floor(totalSeconds / 60) % 60
  const seconds = totalSeconds % 60
  return `${hours ? `${hours}小时 ` : ''}${minutes ? `${minutes}分 ` : ''}${seconds}秒`
}

function describeActivity(weeklyActivity: AdminCallsignSummary['weeklyActivity']): string {
  return activityWeeks.map((week, index) => `${week}${weeklyActivity[index] ? '有记录' : '无记录'}`).join('，')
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
        <button type="button" :disabled="loading || loggingOut" class="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50" @click="load(requestedPage, requestedSort)">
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
                <th scope="col" class="px-1 py-3 sm:px-4">
                  主叫呼号
                </th>
                <th scope="col" title="四个点从左到右由近到远，每个点代表 7 天" class="px-1 py-3 text-center sm:px-4">
                  最近活跃度
                </th>
                <th v-for="column in sortColumns" :key="column.key" scope="col" :title="column.hint" :aria-sort="appliedSort === column.key ? 'descending' : undefined">
                  <button type="button" :aria-label="`按${column.label}降序排序`" :disabled="loading || loggingOut" class="flex w-full items-center gap-0.5 rounded px-1 py-3 transition hover:text-cyan-200 focus-visible:outline-2 focus-visible:outline-cyan-400 sm:gap-1 sm:px-4" :class="[column.key === 'lastSeenAt' ? 'text-start' : 'justify-end text-end', { 'text-cyan-300': appliedSort === column.key }]" @click="changeSort(column.key)">
                    <span>{{ column.label }}</span>
                    <span aria-hidden="true" :class="{ 'text-slate-500': appliedSort !== column.key }">↓</span>
                  </button>
                </th>
                <th scope="col" class="px-1 py-3 text-right sm:px-4">
                  操作
                </th>
              </tr>
            </thead>
            <tbody class="divide-y divide-slate-800/80 tabular-nums">
              <tr v-for="item in page?.items" :key="item.callsign" class="hover:bg-slate-800/40">
                <th scope="row" class="px-1 py-3 font-mono font-medium break-all text-slate-100 sm:px-4">
                  {{ item.callsign }}
                </th>
                <td class="px-1 py-3 text-center sm:px-4">
                  <span role="img" :aria-label="describeActivity(item.weeklyActivity)" :title="describeActivity(item.weeklyActivity)" class="inline-flex items-center gap-0.5 align-middle sm:gap-1">
                    <span v-for="(active, index) in item.weeklyActivity" :key="index" class="size-1.5 rounded-full sm:size-2" :class="active ? 'bg-cyan-400' : 'bg-slate-600'" />
                  </span>
                </td>
                <td class="px-1 py-3 text-right sm:px-4">
                  {{ numberFormat.format(item.recognitionCount) }}
                </td>
                <td class="px-1 py-3 text-right sm:px-4">
                  {{ numberFormat.format(item.reviewedCount) }}
                </td>
                <td class="px-1 py-3 text-slate-300 sm:px-4">
                  <time :datetime="item.lastSeenAt">{{ formatRecordTime(item.lastSeenAt) }}</time>
                </td>
                <td class="px-1 py-3 text-right sm:px-4">
                  {{ formatDuration(item.voicedMs) }}
                </td>
                <td class="px-1 py-3 text-right sm:px-4">
                  <RouterLink :to="{ path: '/records', query: { callsign: item.callsign } }" target="_blank" rel="noopener" :aria-label="`查看记录：${item.callsign}（在新窗口打开）`" class="whitespace-nowrap text-cyan-400 transition hover:text-cyan-300 hover:underline">
                    查看记录
                  </RouterLink>
                </td>
              </tr>
              <tr v-if="!page?.items.length">
                <td colspan="7" class="px-4 py-12 text-center text-sm text-slate-400">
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
