<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { adminSession } from '../admin-session'

defineProps<{
  loggingOut: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ logout: [] }>()
const route = useRoute()
const router = useRouter()
const narrowScreen = window.matchMedia?.('(width < 40rem)')
const mobile = ref(narrowScreen?.matches ?? false)
const menuOpen = ref(false)
const trigger = ref<HTMLButtonElement>()
const navigation = computed(() => {
  const user = adminSession.value
  if (!user)
    return []
  return router.options.routes.filter(page =>
    page.meta?.requiresAuth && (!page.meta.requiresAdmin || user.role === 'admin')
    && (mobile.value || !isCurrentPage(page.path)))
})

function isCurrentPage(path: string) {
  return route.matched.some(current => current.path === path)
}

function updateLayout(event: MediaQueryListEvent) {
  mobile.value = event.matches
  menuOpen.value = false
}

function dismissMenu() {
  if (menuOpen.value) {
    menuOpen.value = false
    trigger.value?.focus()
  }
}

function closeOnFocusOut(event: FocusEvent) {
  if (event.relatedTarget instanceof Node && !(event.currentTarget as HTMLElement).contains(event.relatedTarget))
    menuOpen.value = false
}

narrowScreen?.addEventListener('change', updateLayout)
onBeforeUnmount(() => narrowScreen?.removeEventListener('change', updateLayout))
</script>

<template>
  <header class="fixed inset-x-0 top-0 z-30 h-16 whitespace-nowrap border-b border-slate-800 bg-slate-950" @keydown.esc="dismissMenu">
    <div class="mx-auto flex h-full max-w-screen-2xl items-center justify-between gap-3 px-4 sm:gap-4 sm:px-6 lg:px-8">
      <div v-if="menuOpen" class="fixed inset-x-0 top-16 bottom-0 bg-slate-950/55" aria-hidden="true" @click="dismissMenu" />
      <div class="flex shrink-0 items-center sm:min-w-0 sm:flex-1 sm:gap-4" @focusout="closeOnFocusOut">
        <h1 class="shrink-0 text-base font-semibold tracking-tight sm:text-lg">
          <button
            v-if="mobile"
            ref="trigger"
            type="button"
            class="-ml-2 flex min-h-11 items-center gap-2.5 rounded-lg px-2 transition hover:bg-slate-900 aria-expanded:text-cyan-300"
            aria-controls="admin-navigation"
            :aria-expanded="menuOpen"
            @click="menuOpen = !menuOpen"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="size-5 text-cyan-300" aria-hidden="true">
              <path :d="menuOpen ? 'M5 5l14 14M19 5 5 19' : 'M3 5h18M3 12h18M3 19h18'" />
            </svg>
            {{ route.meta.title }}
          </button>
          <template v-else>
            {{ route.meta.title }}
          </template>
        </h1>
        <nav
          v-show="!mobile || menuOpen"
          id="admin-navigation"
          aria-label="管理导航"
          :class="mobile
            ? 'absolute inset-x-4 top-16 flex max-h-[calc(100dvh-5rem)] flex-col gap-1 overflow-y-auto overscroll-contain rounded-xl border border-slate-700 bg-slate-900 p-1.5 shadow-xl'
            : 'flex flex-wrap items-center gap-x-4 gap-y-0.5'"
        >
          <RouterLink
            v-for="page in navigation"
            :key="page.path"
            :to="isCurrentPage(page.path) ? route.fullPath : page.path"
            class="group shrink-0 text-sm transition"
            :class="mobile
              ? 'flex min-h-12 items-center justify-between rounded-lg px-3.5 font-medium text-slate-200 hover:bg-slate-800 aria-[current=page]:bg-cyan-400/10 aria-[current=page]:text-cyan-300'
              : 'text-slate-400 hover:text-slate-100'"
            @click="dismissMenu"
          >
            {{ page.meta?.title }}
            <svg v-if="mobile" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="hidden size-5 group-aria-[current=page]:block" aria-hidden="true">
              <path d="m4 12 5 5L20 6" />
            </svg>
          </RouterLink>
        </nav>
      </div>
      <div class="flex min-w-0 items-center gap-3 sm:max-w-1/3 sm:gap-4">
        <span class="truncate font-mono text-sm text-slate-300" :title="adminSession?.username" aria-label="当前用户">{{ adminSession?.username || '—' }}</span>
        <button type="button" :disabled="loggingOut || disabled" class="min-h-11 shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 disabled:cursor-wait disabled:opacity-50 sm:min-h-0" @click="menuOpen = false; emit('logout')">
          {{ loggingOut ? '注销中…' : '注销' }}
        </button>
      </div>
    </div>
  </header>
</template>
