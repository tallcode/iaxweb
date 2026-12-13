<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { SiteFooter, SiteHeader } from './components/site-layout'
import SpotPanel from './components/SpotPanel.vue'
import { useMobileLayout } from './composables/use-mobile-layout'
import { useTransmissionFavicon } from './composables/use-transmission-favicon'
import { audioPlayerKey, AudioStreamPlayer } from './services/audio-player'
import { repeaterStateLabels, repeaterSummaryDots } from './services/status-presentation'
import { useStatusStore } from './stores/status-store'

const statusStore = useStatusStore()
const { aiSpotEnabled, hasInitialSnapshot, recentSpots, spotHistoryReady, statusSnapshot } = storeToRefs(statusStore)
const route = useRoute()
const isMobile = useMobileLayout()
const isStatsPage = computed(() => route.name === 'stats')
const isRepeatersPage = computed(() => route.name === 'repeaters')
const hasDocumentScroll = computed(() => isStatsPage.value || isRepeatersPage.value)
const showSpotPanel = computed(() => aiSpotEnabled.value && !hasDocumentScroll.value)
const readyRoutePath = ref<string>()
const isPageReady = computed(() => readyRoutePath.value === route.fullPath)
const isInitialAppReady = computed(() => (hasInitialSnapshot.value || hasDocumentScroll.value) && isPageReady.value)
const hasEnteredApp = ref(false)
const headerRepeaters = computed(() => repeaterSummaryDots(statusSnapshot.value))
const audioPlayer = new AudioStreamPlayer()

provide(audioPlayerKey, audioPlayer)
useTransmissionFavicon(statusSnapshot)

watch(isInitialAppReady, (ready) => {
  if (ready)
    hasEnteredApp.value = true
}, { immediate: true })

onMounted(() => {
  syncViewportHeight()
  window.addEventListener('resize', syncViewportHeight)
  window.visualViewport?.addEventListener('resize', syncViewportHeight)
  watch(() => route.matched.length > 0 && !isRepeatersPage.value, (needsStatus) => {
    if (needsStatus)
      statusStore.startStatusStream()
  }, { immediate: true })
})

onBeforeUnmount(() => {
  void audioPlayer.stop()
  statusStore.stopStatusStream()
  window.removeEventListener('resize', syncViewportHeight)
  window.visualViewport?.removeEventListener('resize', syncViewportHeight)
  document.documentElement.style.removeProperty('--app-height')
})

function syncViewportHeight(): void {
  const height = Math.floor(window.visualViewport?.height ?? window.innerHeight)
  document.documentElement.style.setProperty('--app-height', `${height}px`)
}

function markPageReady(routePath: string): void {
  if (routePath === route.fullPath)
    readyRoutePath.value = routePath
}
</script>

<template>
  <div
    class="map-shell"
    :class="{ 'is-mobile': isMobile, 'is-repeaters': isRepeatersPage, 'has-document-scroll': hasDocumentScroll, 'ai-spot-disabled': !showSpotPanel, 'app-pending': !hasEnteredApp }"
  >
    <SiteHeader v-if="!isMobile || !isRepeatersPage">
      <template #summary>
        <div v-if="!isRepeatersPage" class="header-summary" role="group" aria-label="节点状态" aria-live="polite">
          <span v-for="{ callsign, state, label } in headerRepeaters" :key="callsign" class="dot" :class="state" :title="label">
            <span class="sr-only">{{ label }}</span>
          </span>
        </div>
      </template>
      <template #link="{ href, label }">
        <RouterLink :to="href">
          {{ label }}
        </RouterLink>
      </template>
      <template #legend>
        <div v-if="!isRepeatersPage" class="header-legend">
          <div class="legend">
            <span
              v-for="(label, state) in repeaterStateLabels"
              :key="state"
              :class="{ 'legend-transmitting': state !== 'online' && state !== 'offline' }"
            >
              <i class="dot" :class="state" aria-hidden="true" />{{ label }}
            </span>
          </div>
        </div>
      </template>
    </SiteHeader>
    <RouterView v-slot="{ Component, route: pageRoute }">
      <component :is="Component" :key="pageRoute.fullPath" @page-ready="markPageReady(pageRoute.fullPath)" />
    </RouterView>
    <SpotPanel v-if="showSpotPanel" :history-ready="spotHistoryReady" :nodes="statusSnapshot" :show-source="!isMobile" :spots="recentSpots" />
    <SiteFooter />
  </div>
  <div v-if="!hasEnteredApp" class="app-loading" role="status" aria-label="页面正在加载" />
</template>
