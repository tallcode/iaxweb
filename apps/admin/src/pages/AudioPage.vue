<script setup lang="ts">
import type { AdminAudioCaptcha, AdminAudioClient, AdminAudioNode, AdminAudioPage } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { audioApi } from '../api/audio'
import { ApiError, apiErrorMessage } from '../api/client'
import AdminPageHeader from '../components/AdminPageHeader.vue'
import AudioClientList from '../components/AudioClientList.vue'
import AudioNodeSwitch from '../components/AudioNodeSwitch.vue'
import { useAdminLogout } from '../composables/use-admin-logout'
import { useConditionalAutoRefresh } from '../composables/use-conditional-auto-refresh'

const router = useRouter()
const captcha = ref<AdminAudioCaptcha>({ configured: false, enabled: false })
const nodes = ref<AdminAudioNode[]>([])
const clients = ref<AdminAudioClient[]>([])
const receivedAt = ref(0)
const status = ref('')
const feedback = ref('')
const loading = ref(false)
const saving = ref(false)
let request: AbortController | undefined
const { loggingOut, logout } = useAdminLogout({
  canLogout: () => !saving.value,
  beforeLogout: () => request?.abort(),
  onError: message => status.value = message,
})
const disabled = computed(() => loading.value || saving.value || loggingOut.value)

const refresh = useConditionalAutoRefresh({
  canRefresh: () => !disabled.value && !request,
  refresh: () => load(true),
  atPageTopOnly: false,
})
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

function applyPage(page: AdminAudioPage): void {
  captcha.value = page.captcha
  nodes.value = page.items
  clients.value = page.clients
  receivedAt.value = performance.now()
  status.value = ''
  refresh.markRefreshed()
}

async function load(background = false): Promise<void> {
  if (disabled.value)
    return
  request?.abort()
  if (!background) {
    loading.value = true
    status.value = ''
    feedback.value = ''
  }
  const activeRequest = new AbortController()
  request = activeRequest
  try {
    const page = await audioApi.list(activeRequest.signal)
    if (!activeRequest.signal.aborted)
      applyPage(page)
  }
  catch (error) {
    if (!activeRequest.signal.aborted)
      await reportError(error, '加载音频状态失败，请重试')
  }
  finally {
    if (request === activeRequest) {
      loading.value = false
      request = undefined
    }
  }
}

async function save(action: (signal: AbortSignal) => Promise<void>, fallback: string): Promise<void> {
  if (disabled.value)
    return
  // A pending background refresh may still contain a client we are about to disconnect.
  request?.abort()
  saving.value = true
  status.value = ''
  feedback.value = ''
  const activeRequest = new AbortController()
  request = activeRequest
  try {
    await action(activeRequest.signal)
  }
  catch (error) {
    if (!activeRequest.signal.aborted)
      await reportError(error, fallback)
  }
  finally {
    saving.value = false
    request = undefined
  }
}

function toggleCaptcha(): void {
  if (!captcha.value.configured)
    return
  void save(async (signal) => {
    const page = await audioApi.updateCaptcha(!captcha.value.enabled, signal)
    if (!signal.aborted)
      applyPage(page)
  }, '更新人机验证失败，请刷新状态后重试')
}

function disconnectClient(client: AdminAudioClient): void {
  void save(async (signal) => {
    await audioApi.disconnectClient(client.nodeId, client.id, signal)
    if (signal.aborted)
      return
    clients.value = clients.value.filter(current => current.id !== client.id)
  }, '断开客户端失败，请刷新状态后重试')
}

function applyAction(node: AdminAudioNode, action: 'audio' | 'ai' | 'disconnect'): void {
  if ((action === 'disconnect' && !node.audioEnabled) || (action === 'audio' && !node.audioConfigured) || (action === 'ai' && !node.aiConfigured))
    return
  void save(async (signal) => {
    if (action === 'disconnect') {
      const { disconnected } = await audioApi.disconnect(node.id, signal)
      if (!signal.aborted) {
        clients.value = clients.value.filter(client => client.nodeId !== node.id)
        feedback.value = disconnected
          ? `${node.name} 已断开 ${disconnected} 个网页收听连接。`
          : `${node.name} 当前没有网页客户端在收听。`
      }
      return
    }
    const patch = action === 'audio' ? { audioEnabled: !node.audioEnabled } : { aiEnabled: !node.aiEnabled }
    const updated = await audioApi.update(node.id, patch, signal)
    if (!signal.aborted) {
      nodes.value = nodes.value.map(current => current.id === updated.id ? updated : current)
      if (!updated.audioEnabled)
        clients.value = clients.value.filter(client => client.nodeId !== node.id)
    }
  }, action === 'disconnect' ? '断开客户端失败，请刷新状态后重试' : '更新音频开关失败，请刷新状态后重试')
}
</script>

<template>
  <div class="min-h-dvh bg-slate-950 text-slate-100">
    <AdminPageHeader :logging-out="loggingOut" :disabled="saving" @logout="logout" />
    <main :inert="loggingOut" class="mx-auto w-full max-w-6xl px-4 pt-24 pb-8 sm:px-6 lg:px-8">
      <div class="mb-5 flex items-center justify-end gap-4">
        <AudioNodeSwitch label="开启人机验证" show-label :configured="captcha.configured" :enabled="captcha.enabled" :disabled="disabled" @toggle="toggleCaptcha" />
        <button type="button" :disabled="disabled" class="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 disabled:opacity-50" @click="load()">
          {{ loading ? '刷新中…' : '刷新状态' }}
        </button>
      </div>
      <p v-if="status" role="alert" class="mb-4 rounded-lg border border-red-900/70 bg-red-950/30 px-4 py-3 text-sm text-red-300">
        {{ status }}
      </p>
      <p v-if="feedback" role="status" class="mb-4 rounded-lg border border-cyan-900/70 bg-cyan-950/30 px-4 py-3 text-sm text-cyan-200">
        {{ feedback }}
      </p>
      <section aria-label="节点音频开关" :aria-busy="loading || saving" class="overflow-clip rounded-xl border border-slate-800 bg-slate-900/70">
        <div aria-hidden="true" class="hidden grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_7rem] gap-3 border-b border-slate-800 bg-slate-900 px-5 py-3 text-xs font-medium text-slate-400 md:grid">
          <span>节点</span>
          <span>消息服务</span>
          <span>网页收听</span>
          <span>AI 识别</span>
          <span class="text-center">网页客户端</span>
        </div>
        <ul v-if="nodes.length" role="list" class="divide-y divide-slate-800/80">
          <li v-for="node in nodes" :key="node.id" class="grid grid-cols-2 items-center gap-x-3 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))_7rem] md:px-5">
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
              <span>{{ node.connected ? '消息服务已连接' : node.audioEnabled || node.aiEnabled ? '等待连接消息服务' : '已停止' }}</span>
            </div>
            <div>
              <p class="text-xs text-slate-400 md:hidden">
                网页收听
              </p>
              <AudioNodeSwitch :label="`${node.name} 网页收听`" :configured="node.audioConfigured" :enabled="node.audioEnabled" :disabled="disabled" @toggle="applyAction(node, 'audio')" />
            </div>
            <div>
              <p class="text-xs text-slate-400 md:hidden">
                AI 识别
              </p>
              <AudioNodeSwitch :label="`${node.name} AI 识别`" :configured="node.aiConfigured" :enabled="node.aiEnabled" :disabled="disabled" @toggle="applyAction(node, 'ai')" />
            </div>
            <button
              type="button"
              :aria-label="`断开客户端（${node.name}）`"
              :disabled="disabled || !node.audioEnabled"
              class="col-span-2 min-h-9 rounded-lg border border-amber-700/60 px-3 py-1.5 text-xs font-medium text-amber-200 transition enabled:hover:border-amber-500 enabled:hover:bg-amber-950/50 disabled:border-slate-700 disabled:text-slate-500 md:col-span-1"
              @click="applyAction(node, 'disconnect')"
            >
              断开客户端
            </button>
          </li>
        </ul>
        <p v-else class="px-4 py-12 text-center text-sm text-slate-400">
          {{ loading ? '加载中…' : '暂无节点音频状态' }}
        </p>
      </section>
      <AudioClientList
        :clients="clients"
        :nodes="nodes"
        :received-at="receivedAt"
        :loading="loading"
        :disabled="disabled"
        @disconnect="disconnectClient"
      />
    </main>
  </div>
</template>
