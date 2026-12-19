<script setup lang="ts">
import type { AdminAudioClient, AdminAudioNode } from '@iaxweb/contracts'
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const props = defineProps<{
  clients: AdminAudioClient[]
  nodes: AdminAudioNode[]
  receivedAt: number
  loading: boolean
  disabled: boolean
}>()
defineEmits<{ disconnect: [client: AdminAudioClient] }>()

const nodeNames = computed(() => new Map(props.nodes.map(node => [node.id, node.name])))
const invalidCount = computed(() => props.clients.filter(client => !client.valid).length)
const now = ref(performance.now())
const elapsedMs = computed(() => Math.max(0, now.value - props.receivedAt))
let timer: number
onMounted(() => {
  timer = window.setInterval(() => {
    now.value = performance.now()
  }, 1000)
})
onBeforeUnmount(() => window.clearInterval(timer))

function formatDuration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0'))
    .join(':')
}
</script>

<template>
  <section aria-labelledby="audio-clients-title" :aria-busy="loading" class="mt-8">
    <div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 id="audio-clients-title" class="text-base font-semibold">
        客户端管理
      </h2>
      <span class="rounded-full bg-slate-800 px-2.5 py-1 text-xs tabular-nums text-slate-300">{{ clients.length }} 个连接</span>
      <span v-if="invalidCount" class="rounded-full bg-amber-400/10 px-2.5 py-1 text-xs tabular-nums text-amber-200">{{ invalidCount }} 个无效</span>
    </div>
    <div class="overflow-clip rounded-xl border border-slate-800 bg-slate-900/70">
      <table class="w-full table-fixed text-left text-sm" aria-labelledby="audio-clients-title">
        <thead class="hidden bg-slate-900 text-xs text-slate-400 sm:table-header-group">
          <tr>
            <th scope="col" class="w-2/5 px-5 py-3 font-medium">
              IP 地址
            </th>
            <th scope="col" class="w-1/5 px-3 py-3 font-medium">
              收听时长
            </th>
            <th scope="col" class="px-3 py-3 font-medium">
              收听节点
            </th>
            <th scope="col" class="w-[9.5rem] px-5 py-3 text-center font-medium">
              操作
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-slate-800/80 sm:border-t sm:border-slate-800">
          <tr v-for="client in clients" :key="client.id" class="grid grid-cols-[1fr_auto] items-center gap-2 px-4 py-3 sm:table-row">
            <td class="col-span-2 sm:px-5 sm:py-3">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span class="font-mono text-sm break-all text-slate-100">{{ client.ip ?? '未知 IP' }}</span>
                <span class="rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap" :class="client.valid ? 'bg-emerald-400/10 text-emerald-200' : 'bg-amber-400/10 text-amber-200'">
                  {{ client.valid ? '有效' : '无效' }}
                </span>
              </div>
            </td>
            <td class="font-mono text-xs text-slate-300 tabular-nums sm:px-3 sm:py-3 sm:text-sm">
              <span class="font-sans text-slate-400 sm:hidden">收听时长</span> {{ formatDuration(client.durationMs + elapsedMs) }}
            </td>
            <td class="col-start-1 row-start-2 break-words text-slate-200 sm:px-3 sm:py-3">
              {{ nodeNames.get(client.nodeId) ?? '未知节点' }}
            </td>
            <td class="col-start-2 row-span-2 row-start-2 text-center sm:px-5 sm:py-3">
              <button
                type="button"
                :aria-label="`断开 ${client.ip ?? '未知 IP'} 在 ${nodeNames.get(client.nodeId) ?? '未知节点'} 的收听（${client.valid ? '有效' : '无效'}）`"
                :disabled="disabled"
                class="min-h-9 rounded-lg border border-amber-700/60 px-4 py-1.5 text-xs font-medium text-amber-200 transition enabled:hover:border-amber-500 enabled:hover:bg-amber-950/50 disabled:opacity-50"
                @click="$emit('disconnect', client)"
              >
                断开
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="!clients.length" class="px-4 py-10 text-center text-sm text-slate-400">
        {{ loading ? '加载中…' : '暂无网页客户端收听' }}
      </p>
    </div>
  </section>
</template>
