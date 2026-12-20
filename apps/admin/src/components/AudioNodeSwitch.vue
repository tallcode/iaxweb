<script setup lang="ts">
defineProps<{
  label: string
  configured: boolean
  enabled: boolean
  disabled: boolean
  showLabel?: boolean
}>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    role="switch"
    :aria-label="label"
    :aria-checked="enabled"
    :disabled="!configured || disabled"
    class="group flex min-h-9 items-center gap-2.5 rounded-md pr-1 text-left"
    @click="emit('toggle')"
  >
    <span
      aria-hidden="true"
      class="relative h-5 w-9 shrink-0 rounded-full border transition-colors"
      :class="enabled ? 'border-cyan-500 bg-cyan-700 group-enabled:group-hover:bg-cyan-600' : 'border-slate-700 bg-slate-800 group-enabled:group-hover:border-slate-500'"
    >
      <span
        class="absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform"
        :class="enabled ? 'translate-x-4 bg-cyan-50' : configured ? 'bg-slate-400' : 'bg-slate-600'"
      />
    </span>
    <span class="whitespace-nowrap text-xs" :class="enabled ? 'text-cyan-200' : 'text-slate-400'">
      {{ showLabel ? label : configured ? enabled ? '已开启' : '已暂停' : '配置未启用' }}
    </span>
  </button>
</template>
