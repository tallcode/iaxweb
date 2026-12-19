<script setup lang="ts">
import type { AdminNoticesPage, Notice } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ApiError, apiErrorMessage } from '../api/client'
import { noticesApi } from '../api/notices'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import NoticeDialog from '../components/NoticeDialog.vue'
import { useAdminLogout } from '../composables/use-admin-logout'

const noticeTime = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
const router = useRouter()
const page = ref<AdminNoticesPage>()
const dialog = ref<InstanceType<typeof NoticeDialog>>()
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const saveError = ref('')
const feedback = ref('')
const now = ref(Date.now())
const controller = new AbortController()
const { signal } = controller
const { loggingOut, logout } = useAdminLogout({
  canLogout: () => !saving.value,
  beforeLogout: () => dialog.value?.close(),
  onError: message => error.value = message,
})
const disabled = computed(() => loading.value || saving.value || loggingOut.value)
const notices = computed(() => (page.value?.items ?? []).map(item => ({
  item,
  status: noticeStatus(item),
})))
let timer: number

function noticeStatus(item: Notice): string {
  if (!item.enabled)
    return '已停用'
  if (Date.parse(item.startAt) > now.value)
    return '待发布'
  if (item.endAt && Date.parse(item.endAt) <= now.value)
    return '已结束'
  return '展示中'
}

onMounted(() => {
  void load()
  timer = window.setInterval(() => now.value = Date.now(), 1000)
})
onBeforeUnmount(() => {
  controller.abort()
  window.clearInterval(timer)
})

async function reportError(cause: unknown, action: 'load' | 'save' | 'toggle'): Promise<void> {
  if (signal.aborted)
    return
  if (cause instanceof ApiError && cause.status === 401)
    await router.replace('/')
  else if (cause instanceof ApiError && cause.status === 403)
    await router.replace('/records')
  else if (action === 'save')
    saveError.value = apiErrorMessage(cause, '保存公告失败，请重试')
  else
    error.value = apiErrorMessage(cause, action === 'toggle' ? '更新公告状态失败，请重试' : '加载公告失败，请重试')
}

async function load(): Promise<void> {
  if (disabled.value)
    return
  loading.value = true
  error.value = feedback.value = ''
  try {
    page.value = await noticesApi.list(signal)
  }
  catch (cause) {
    await reportError(cause, 'load')
  }
  finally {
    loading.value = false
  }
}

function open(index = -1, deleting = false): void {
  saveError.value = feedback.value = ''
  dialog.value?.open(index, page.value?.items[index], deleting)
}

async function save(index: number, notice?: Notice, action: 'save' | 'toggle' = 'save'): Promise<void> {
  if (disabled.value || !page.value)
    return
  const items = [...page.value.items]
  if (index === -1 && notice)
    items.unshift(notice)
  else if (notice)
    items[index] = { ...notice, id: items[index]?.id }
  else
    items.splice(index, 1)
  saving.value = true
  saveError.value = feedback.value = error.value = ''
  try {
    page.value = await noticesApi.save({ items, revision: page.value.revision }, signal)
    now.value = Date.now()
    if (action === 'toggle') {
      feedback.value = notice?.enabled ? '公告已启用' : '公告已停用'
    }
    else {
      feedback.value = notice ? '公告已保存' : '公告已删除'
      dialog.value?.close()
    }
  }
  catch (cause) {
    await reportError(cause, action)
  }
  finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="min-h-dvh bg-slate-950 text-slate-100">
    <AdminPageHeader :logging-out="loggingOut" :disabled="saving" @logout="logout" />
    <main :inert="loggingOut" class="mx-auto w-full max-w-6xl px-4 pt-24 pb-8 sm:px-6 lg:px-8">
      <div class="mb-5 flex flex-wrap items-center gap-3 text-sm">
        <span class="text-slate-400">共 {{ notices.length }} 条公告</span>
        <span role="status" class="text-cyan-200">{{ feedback }}</span>
        <button type="button" :disabled="disabled" class="ml-auto rounded-lg border border-slate-700 px-3 py-2 text-slate-300 hover:bg-slate-800 disabled:opacity-50" @click="load">
          刷新
        </button>
        <button type="button" :disabled="disabled || !page" class="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-2 font-medium text-white hover:bg-cyan-500 disabled:opacity-50" @click="open()">
          <svg class="size-4" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg>
          新增公告
        </button>
      </div>
      <p v-if="error" role="alert" class="mb-4 rounded-lg border border-red-900/70 bg-red-950/30 p-3 text-sm text-red-300">
        {{ error }}
      </p>
      <section aria-label="公告列表" :aria-busy="loading" class="overflow-clip rounded-xl border border-slate-800 bg-slate-900/70 text-sm">
        <div class="hidden grid-cols-[1fr_15rem_11rem] gap-5 border-b border-slate-800 bg-slate-900 px-5 py-3 text-xs text-slate-400 md:grid">
          <span>公告内容</span><span>展示时间（北京时间）</span><span class="text-center">操作</span>
        </div>
        <ul class="divide-y divide-slate-800">
          <li v-for="({ item, status }, index) in notices" :key="item.id" class="grid gap-3 px-5 py-5 md:grid-cols-[1fr_15rem_11rem] md:items-center md:gap-5">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="shrink-0 rounded-md px-2 py-1 text-xs" :class="status === '展示中' ? 'bg-emerald-400/10 text-emerald-300' : status === '待发布' ? 'bg-amber-400/10 text-amber-300' : 'bg-slate-800 text-slate-400'">{{ status }}</span>
                <h2 class="text-base font-semibold break-all">
                  {{ item.title }}
                </h2>
              </div>
              <p class="mt-2 line-clamp-3 leading-relaxed break-all whitespace-pre-line text-slate-300">
                {{ item.content }}
              </p>
            </div>
            <div class="space-y-1 text-xs text-slate-300 tabular-nums sm:text-sm">
              <p><span class="mr-3 text-slate-500">开始</span>{{ noticeTime.format(Date.parse(item.startAt)) }}</p>
              <p><span class="mr-3 text-slate-500">结束</span>{{ item.endAt ? noticeTime.format(Date.parse(item.endAt)) : '长期有效' }}</p>
            </div>
            <div class="flex justify-end gap-2 md:justify-center">
              <button type="button" :disabled="disabled" class="rounded-lg px-2 py-2 disabled:opacity-50" :class="item.enabled ? 'text-amber-300 hover:bg-amber-400/10' : 'text-emerald-300 hover:bg-emerald-400/10'" @click="save(index, { ...item, enabled: !item.enabled }, 'toggle')">
                {{ item.enabled ? '停用' : '启用' }}
              </button>
              <button type="button" :disabled="disabled" class="rounded-lg px-2 py-2 text-cyan-300 hover:bg-cyan-400/10" @click="open(index)">
                编辑
              </button>
              <button type="button" :disabled="disabled" class="rounded-lg px-2 py-2 text-red-400 hover:bg-red-400/10" @click="open(index, true)">
                删除
              </button>
            </div>
          </li>
        </ul>
        <p v-if="!notices.length" class="py-12 text-center text-slate-400">
          {{ loading ? '加载中…' : error ? '无法获取公告列表' : '暂无公告' }}
        </p>
      </section>
    </main>
    <NoticeDialog ref="dialog" :saving="saving" :error="saveError" @save="save" />
  </div>
</template>
