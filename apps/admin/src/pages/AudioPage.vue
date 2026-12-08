<script setup lang="ts">
import type { AdminAudioNode } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { adminSession } from '../admin-session'
import { audioApi } from '../api/audio'
import { ApiError, apiErrorMessage } from '../api/client'
import { sessionApi } from '../api/session'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import AudioNodeSwitch from '../components/AudioNodeSwitch.vue'
import { useConditionalAutoRefresh } from '../composables/use-conditional-auto-refresh'

const router = useRouter()
const nodes = ref<AdminAudioNode[]>([])
const status = ref('')
const loading = ref(false)
const saving = ref(false)
const loggingOut = ref(false)
const disabled = computed(() => loading.value || saving.value || loggingOut.value)
let request: AbortController | undefined

const refresh = useConditionalAutoRefresh({ canRefresh: () => !disabled.value, refresh: load, intervalMs: 30_000 })
onMounted(() => void load())
onBeforeUnmount(() => request?.abort())

async function reportError(error: unknown, fallback: string): Promise<void> {
  if (error instanceof ApiError && error.status === 401)
    await router.replace('/')
  else if (error instanceof ApiError && error.status === 403)
    await router.replace('/records')
  else
    status.value = apiErrorMessage(error, fallback)
}

async function load(): Promise<void> {
  if (disabled.value)
    return
  loading.value = true
  status.value = ''
  const activeRequest = new AbortController()
  request = activeRequest
  try {
    const page = await audioApi.list(activeRequest.signal)
    if (!activeRequest.signal.aborted) {
      nodes.value = page.items
      refresh.markRefreshed()
    }
  }
  catch (error) {
    if (!activeRequest.signal.aborted)
      await reportError(error, '加载音频状态失败，请重试')
  }
  finally {
    loading.value = false
    request = undefined
  }
}

async function toggle(node: AdminAudioNode, feature: 'audio' | 'ai'): Promise<void> {
  if (disabled.value || (feature === 'audio' ? !node.audioConfigured : !node.aiConfigured))
    return
  saving.value = true
  status.value = ''
  const activeRequest = new AbortController()
  request = activeRequest
  const patch = feature === 'audio' ? { audioEnabled: !node.audioEnabled } : { aiEnabled: !node.aiEnabled }
  try {
    const updated = await audioApi.update(node.id, patch, activeRequest.signal)
    if (!activeRequest.signal.aborted)
      nodes.value = nodes.value.map(current => current.id === updated.id ? updated : current)
  }
  catch (error) {
    if (!activeRequest.signal.aborted)
      await reportError(error, '更新音频开关失败，请刷新状态后重试')
  }
  finally {
    saving.value = false
    request = undefined
  }
}

async function logout(): Promise<void> {
  if (saving.value || loggingOut.value)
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
</script>

<template>
  <div class="min-h-dvh bg-slate-950 text-slate-100">
    <AdminPageHeader title="音频管理" :username="adminSession?.username ?? ''" :logging-out="loggingOut" :disabled="saving" @logout="logout">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 sm:gap-x-4">
        <RouterLink to="/records" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
          记录管理
        </RouterLink>
        <RouterLink to="/callsigns" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
          呼号管理
        </RouterLink>
        <RouterLink to="/users" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
          用户管理
        </RouterLink>
      </div>
    </AdminPageHeader>
    <main :inert="loggingOut" class="mx-auto w-full max-w-6xl px-4 pt-24 pb-8 sm:px-6 lg:px-8">
      <div class="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p class="max-w-lg text-sm leading-relaxed text-slate-400">
          可临时暂停或恢复节点配置中已启用的功能。服务重启后恢复为配置值。
        </p>
        <button type="button" :disabled="disabled" class="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50" @click="load">
          {{ loading ? '刷新中…' : '刷新状态' }}
        </button>
      </div>
      <p v-if="status" role="alert" class="mb-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-300">
        {{ status }}
      </p>
      <section aria-label="节点音频开关" :aria-busy="loading || saving" class="overflow-clip rounded-xl border border-slate-800 bg-slate-900/70">
        <div aria-hidden="true" class="hidden grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3 text-xs font-medium text-slate-400 md:grid">
          <span>节点</span>
          <span>音频流</span>
          <span>网页收听</span>
          <span>AI 识别</span>
        </div>
        <ul v-if="nodes.length" role="list" class="divide-y divide-slate-800/80">
          <li v-for="node in nodes" :key="node.id" class="grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] md:px-5">
            <div class="min-w-0">
              <div class="break-words text-sm font-semibold text-slate-100">
                {{ node.name }}
              </div>
              <div class="mt-0.5 font-mono text-xs text-slate-400">
                {{ node.id }}
              </div>
            </div>
            <div class="flex items-center justify-end gap-2 text-xs text-slate-300 md:justify-start">
              <span aria-hidden="true" class="size-1.5 shrink-0 rounded-full" :class="node.connected ? 'bg-emerald-400' : node.audioEnabled || node.aiEnabled ? 'bg-amber-400' : 'bg-slate-600'" />
              <span>{{ node.connected ? '已连接' : node.audioEnabled || node.aiEnabled ? '等待连接' : '已停止' }}</span>
            </div>
            <div>
              <p class="text-xs text-slate-400 md:hidden">
                网页收听
              </p>
              <AudioNodeSwitch :label="`${node.name} 网页收听`" :configured="node.audioConfigured" :enabled="node.audioEnabled" :disabled="disabled" @toggle="toggle(node, 'audio')" />
            </div>
            <div>
              <p class="text-xs text-slate-400 md:hidden">
                AI 识别
              </p>
              <AudioNodeSwitch :label="`${node.name} AI 识别`" :configured="node.aiConfigured" :enabled="node.aiEnabled" :disabled="disabled" @toggle="toggle(node, 'ai')" />
            </div>
          </li>
        </ul>
        <p v-else class="px-4 py-12 text-center text-sm text-slate-400">
          {{ loading ? '加载中…' : '暂无节点音频状态' }}
        </p>
      </section>
    </main>
  </div>
</template>
