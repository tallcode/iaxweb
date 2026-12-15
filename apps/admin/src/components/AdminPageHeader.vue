<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { adminSession } from '../admin-session'

defineProps<{
  loggingOut: boolean
  disabled?: boolean
}>()
const emit = defineEmits<{ logout: [] }>()
const route = useRoute()
const router = useRouter()
const navigation = computed(() => {
  const user = adminSession.value
  if (!user)
    return []
  return router.options.routes.filter(page =>
    page.meta?.requiresAuth && (!page.meta.requiresAdmin || user.role === 'admin')
    && !route.matched.some(current => current.path === page.path))
})
</script>

<template>
  <header class="fixed inset-x-0 top-0 z-30 h-16 whitespace-nowrap border-b border-slate-800 bg-slate-950">
    <div class="mx-auto flex h-full max-w-screen-2xl items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6 lg:px-8">
      <h1 class="shrink-0 text-base font-semibold tracking-tight sm:text-lg">
        {{ route.meta.title }}
      </h1>
      <nav class="flex min-w-0 flex-1 items-center justify-start" aria-label="管理导航">
        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 sm:gap-x-4">
          <RouterLink v-for="page in navigation" :key="page.path" :to="page.path" class="shrink-0 text-xs text-slate-400 transition hover:text-slate-100 sm:text-sm">
            {{ page.meta?.title }}
          </RouterLink>
        </div>
      </nav>
      <div class="flex min-w-0 max-w-3/10 items-center gap-2 sm:max-w-1/3 sm:gap-4">
        <span class="truncate font-mono text-sm text-slate-300" :title="adminSession?.username" aria-label="当前用户">{{ adminSession?.username || '—' }}</span>
        <button type="button" :disabled="loggingOut || disabled" class="shrink-0 rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:border-slate-500 hover:bg-slate-800 focus:outline-none disabled:cursor-wait disabled:opacity-50" @click="emit('logout')">
          {{ loggingOut ? '注销中…' : '注销' }}
        </button>
      </div>
    </div>
  </header>
</template>
