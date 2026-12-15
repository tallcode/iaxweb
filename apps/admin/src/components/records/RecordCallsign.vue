<script setup lang="ts">
import type { PersistedRecord } from '@iaxweb/contracts'
import CallsignEditor from './CallsignEditor.vue'
import CallsignText from './CallsignText.vue'

defineProps<{
  record: PersistedRecord
  editing: boolean
  disabled: boolean
  saving: boolean
  save: (value: string | null) => Promise<boolean>
}>()
const emit = defineEmits<{ begin: [], close: [] }>()
</script>

<template>
  <CallsignEditor v-if="editing" :value="record.effectiveCallsign" :disabled="saving" :save="save" @close="emit('close')" />
  <button v-else type="button" class="inline-flex h-8 cursor-text items-center font-mono focus:outline-none disabled:cursor-default" :class="record.manualCallsign !== null ? 'text-emerald-400' : record.callsignAlgorithm === 'stage2_feature' ? 'text-slate-500' : 'text-white'" :disabled="disabled" aria-label="编辑主叫呼号" @click="emit('begin')">
    <CallsignText :original="record.callsign" :manual="record.manualCallsign" :algorithm="record.callsignAlgorithm" />
  </button>
</template>
