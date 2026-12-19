<script setup lang="ts">
import type { Notice } from '@iaxweb/contracts'
import { noticeSchema } from '@iaxweb/contracts'
import { nextTick, reactive, ref } from 'vue'

const props = defineProps<{ saving: boolean, error: string }>()
const emit = defineEmits<{ save: [index: number, notice?: Notice] }>()
const dialog = ref<HTMLDialogElement>()
const target = ref(-1)
const deleting = ref(false)
const validation = ref('')
const draft = reactive({ enabled: true, title: '', content: '', startAt: '', endAt: '' })
const inputClass = 'block w-full min-w-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 outline-none focus:border-cyan-500'

// datetime-local has no timezone. Always edit the same UTC+8 wall time.
function beijingTime(timestamp: number): string {
  return new Date(timestamp + 8 * 3_600_000).toISOString().slice(0, 16)
}

async function open(index: number, notice: Notice | undefined, remove: boolean): Promise<void> {
  target.value = index
  deleting.value = remove
  validation.value = ''
  draft.enabled = notice?.enabled ?? true
  draft.title = notice?.title ?? ''
  draft.content = notice?.content ?? ''
  draft.startAt = beijingTime(notice ? Date.parse(notice.startAt) : Date.now())
  draft.endAt = notice?.endAt ? beijingTime(Date.parse(notice.endAt)) : ''
  await nextTick()
  dialog.value?.showModal()
}

function close(): void {
  dialog.value?.close()
}

function submit(): void {
  if (props.saving)
    return
  if (deleting.value) {
    emit('save', target.value)
    return
  }
  validation.value = ''
  if (!draft.title.trim() || !draft.content.trim()) {
    validation.value = '请输入公告标题和正文'
    return
  }
  const parsed = noticeSchema.safeParse({
    enabled: draft.enabled,
    title: draft.title,
    content: draft.content,
    startAt: `${draft.startAt}:00+08:00`,
    ...(draft.endAt ? { endAt: `${draft.endAt}:00+08:00` } : {}),
  })
  if (!parsed.success) {
    validation.value = '请检查时间，结束时间必须晚于开始时间'
    return
  }
  emit('save', target.value, parsed.data)
}

defineExpose({ open, close })
</script>

<template>
  <dialog
    ref="dialog"
    aria-labelledby="notice-dialog-title"
    class="m-auto w-[calc(100%_-_2rem)] rounded-2xl border border-slate-700 bg-slate-900 p-5 text-slate-100 shadow-2xl backdrop:bg-slate-950/75 backdrop:backdrop-blur-sm sm:p-6"
    :class="deleting ? 'max-w-md' : 'max-w-2xl'"
    @cancel="saving && $event.preventDefault()"
  >
    <form class="space-y-4" @submit.prevent="submit">
      <h2 id="notice-dialog-title" class="text-lg font-semibold">
        {{ deleting ? '删除公告' : target < 0 ? '新增公告' : '编辑公告' }}
      </h2>
      <p v-if="deleting" class="text-sm leading-6 break-all text-slate-300">
        确定删除「{{ draft.title }}」？删除后无法恢复。
      </p>
      <fieldset v-else :disabled="saving" class="grid min-w-0 gap-4 text-sm text-slate-300">
        <label class="grid min-w-0 gap-2">
          公告标题
          <input v-model="draft.title" autofocus required :class="inputClass">
        </label>
        <label class="grid min-w-0 gap-2">
          公告正文
          <textarea v-model="draft.content" required rows="5" class="resize-y leading-6" :class="inputClass" />
        </label>
        <div class="grid min-w-0 gap-4 sm:grid-cols-2">
          <label class="grid min-w-0 gap-2">
            开始时间
            <input v-model="draft.startAt" type="datetime-local" step="60" required :class="inputClass">
          </label>
          <label class="grid min-w-0 gap-2">
            结束时间（选填）
            <input v-model="draft.endAt" type="datetime-local" step="60" :class="inputClass">
          </label>
        </div>
        <p class="text-xs text-slate-400">
          使用北京时间，结束时间留空则长期有效。
        </p>
        <label class="flex w-fit items-center gap-2">
          <input v-model="draft.enabled" type="checkbox" class="size-4 accent-cyan-500">
          启用公告
        </label>
      </fieldset>
      <p v-if="validation || error" role="alert" class="text-sm text-red-400">
        {{ validation || error }}
      </p>
      <div class="flex justify-end gap-3 pt-2 text-sm">
        <button type="button" :disabled="saving" class="rounded-lg border border-slate-600 px-4 py-2 hover:bg-slate-800 disabled:opacity-50" @click="close">
          取消
        </button>
        <button type="submit" :disabled="saving" class="rounded-lg px-4 py-2 font-medium text-white disabled:opacity-50" :class="deleting ? 'bg-red-600 hover:bg-red-500' : 'bg-cyan-600 hover:bg-cyan-500'">
          {{ saving ? '提交中…' : deleting ? '确认删除' : '保存公告' }}
        </button>
      </div>
    </form>
  </dialog>
</template>
