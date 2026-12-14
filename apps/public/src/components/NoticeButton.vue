<script setup lang="ts">
import type { Notice } from '@iaxweb/contracts'
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineProps<{ notices: Notice[] }>()

const slot = ref<HTMLElement>()
const content = ref<HTMLElement>()
const title = ref<HTMLElement>()
const compact = ref(true)
let observer: ResizeObserver | undefined

onMounted(() => {
  const container = slot.value!
  const row = content.value!
  const headline = title.value!
  // The hidden title retains its natural width outside the compact row.
  observer = new ResizeObserver(() => {
    const fullWidth = row.getBoundingClientRect().width + (compact.value ? headline.getBoundingClientRect().width : 0)
    compact.value = fullWidth > container.getBoundingClientRect().width
  })
  observer.observe(container)
  observer.observe(headline)
})

onBeforeUnmount(() => observer?.disconnect())

const dialog = ref<HTMLDialogElement>()
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'long',
  timeZone: 'Asia/Shanghai',
})
</script>

<template>
  <div ref="slot" class="notice-slot">
    <button
      type="button"
      class="notice-trigger"
      :class="{ compact }"
      aria-haspopup="dialog"
      :aria-label="`查看通知公告，${notices[0]?.title}`"
      :title="notices[0]?.title"
      @click="dialog?.showModal()"
    >
      <span ref="content" class="notice-content">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 9h4l11-5v15L8 14H4a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2Zm4 0v5m-3 0 1.5 6h3L8 14m13-4q2 1.5 0 3" />
        </svg>
        <span class="notice-label">公告</span>
        <span ref="title" class="notice-title">{{ notices[0]?.title }}</span>
        <svg class="notice-arrow" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
          <path d="m9 5 7 7-7 7" />
        </svg>
      </span>
    </button>
  </div>
  <dialog ref="dialog" class="notice-dialog" aria-labelledby="notice-heading" @click.self="dialog?.close()">
    <header>
      <h2 id="notice-heading">
        通知公告
      </h2>
      <button class="notice-close" type="button" aria-label="关闭公告" @click="dialog?.close()">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M6 18 18 6" />
        </svg>
      </button>
    </header>
    <article v-for="notice in notices" :key="notice.id ?? notice.startAt + notice.title">
      <h3>{{ notice.title }}</h3>
      <p>{{ notice.content }}</p>
      <time :datetime="notice.startAt">{{ dateFormat.format(new Date(notice.startAt)) }}发布</time>
    </article>
  </dialog>
</template>

<style>
.notice-trigger,
.notice-close {
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 0.3rem;
  cursor: pointer;
}

.notice-slot {
  flex: 1;
  min-width: 4.25rem;
  contain: inline-size;
}

.notice-trigger {
  position: relative;
  justify-content: flex-start;
  max-width: 100%;
  height: 1.75rem;
  overflow: hidden;
  font-size: 0.75rem;
  color: #80d7d2;
}

.header-summary:has(+ .notice-slot)::after {
  content: '';
  width: 1px;
  height: 0.94rem;
  margin-inline: 0.75rem 0.6rem;
  background: #33414e;
}

.notice-content {
  display: flex;
  flex: none;
  align-items: center;
  --notice-gap: 0.4rem;

  padding-inline: 0.625rem;
  white-space: nowrap;
}

.notice-trigger.compact .notice-title {
  position: absolute;
  visibility: hidden;
}

.notice-label {
  margin-inline: var(--notice-gap);
  font-weight: 600;
}

.notice-title {
  width: max-content;
  padding-inline: 0.2rem var(--notice-gap);
  color: #d6e2ec;
}

.notice-arrow,
.notice-close {
  color: #89a8b2;
}

.notice-close:hover {
  background: rgb(255 255 255 / 6%);
}

.notice-trigger:focus-visible,
.notice-close:focus-visible {
  outline: 2px solid #5dbfbd;
}

.is-mobile .header-summary:has(+ .notice-slot)::after {
  height: 0.75rem;
  margin-inline: 0.38rem 0;
}

.is-mobile .notice-trigger {
  height: 2.25rem;
  margin-block: -0.65rem;
}

.is-mobile .notice-content {
  --notice-gap: 0.25rem;

  padding-inline: 0.2rem;
}

.notice-dialog {
  position: fixed;
  inset: 0;
  margin: auto;
  width: min(27rem, calc(100vw - 2rem));
  max-height: 85dvh;
  overflow: auto;
  overscroll-behavior: contain;
  border: 1px solid #334858;
  border-radius: 0.8rem;
  background: #121e2a;
  color: #ebf3fb;
  box-shadow: 0 1.6rem 5rem rgb(0 0 0 / 50%);
}

.notice-dialog::backdrop {
  background: rgb(4 9 15 / 68%);
  backdrop-filter: blur(3px);
}

.notice-dialog header {
  position: sticky;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 0.75rem 0.5rem 1.35rem;
  background: inherit;
}

.notice-dialog h2 {
  color: #80d7d2;
  font-size: 0.85rem;
  font-weight: 600;
}

.notice-close {
  width: 2.5rem;
  height: 2.5rem;
}

.notice-dialog article {
  padding: 0 1.35rem 1.35rem;
  overflow-wrap: anywhere;
}

.notice-dialog article + article {
  border-top: 1px solid #2d4050;
  padding-top: 1.35rem;
}

.notice-dialog h3 {
  font-size: 1.2rem;
  font-weight: 650;
}

.notice-dialog p {
  margin-block: 0.75rem 1rem;
  color: #c1ceda;
  font-size: 0.9rem;
  line-height: 1.8;
  white-space: pre-wrap;
}

.notice-dialog time {
  color: #8fa3b7;
  font-size: 0.75rem;
}
</style>
