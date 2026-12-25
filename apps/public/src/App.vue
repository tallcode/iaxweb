<script setup lang="ts">
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, provide } from 'vue'
import { useRoute } from 'vue-router'
import NoticeButton from './components/NoticeButton.vue'
import { SiteFooter, SiteHeader } from './components/site-layout'
import SpotPanel from './components/SpotPanel.vue'
import { useMobileLayout } from './composables/use-mobile-layout'
import { useTransmissionFavicon } from './composables/use-transmission-favicon'
import { authorizeAudio } from './services/audio-authorization'
import { audioPlayerKey, AudioStreamPlayer } from './services/audio-player'
import { repeaterStateLabels, repeaterSummaryGroups } from './services/status-presentation'
import { useStatusStore } from './stores/status-store'

const statusStore = useStatusStore()
const { aiSpotEnabled, hasInitialSnapshot, notices, recentSpots, spotHistoryReady, statusSnapshot } = storeToRefs(statusStore)
const route = useRoute()
const isMobile = useMobileLayout()
const isStatsPage = computed(() => route.name === 'stats')
const isRepeatersPage = computed(() => route.name === 'repeaters')
const hasDocumentScroll = computed(() => isStatsPage.value || isRepeatersPage.value)
const initialSpots = document.querySelector('meta[name="ai-spots"][content="enabled"]') !== null
const showSpotPanel = computed(() => !hasDocumentScroll.value && (hasInitialSnapshot.value ? aiSpotEnabled.value : initialSpots))
const headerGroups = computed(() => repeaterSummaryGroups(statusSnapshot.value))
const audioPlayer = new AudioStreamPlayer(authorizeAudio)

provide(audioPlayerKey, audioPlayer)
useTransmissionFavicon(statusSnapshot)

onMounted(() => {
  syncViewportHeight()
  window.addEventListener('resize', syncViewportHeight)
  window.visualViewport?.addEventListener('resize', syncViewportHeight)
  statusStore.startStatusStream()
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
</script>

<template>
  <div
    class="map-shell"
    :class="{ 'is-mobile': isMobile, 'is-repeaters': isRepeatersPage, 'has-document-scroll': hasDocumentScroll, 'ai-spot-disabled': !showSpotPanel, 'has-snapshot': hasInitialSnapshot }"
  >
    <SiteHeader>
      <template #summary>
        <div class="header-start">
          <div v-if="hasInitialSnapshot && headerGroups.length" class="header-summary" role="group" aria-label="节点状态" aria-live="polite">
            <span v-for="group in headerGroups" :key="group.id" class="summary-group" role="group" :aria-label="group.name">
              <span v-for="{ id, state, label } in group.dots" :key="id" class="dot" :class="state" :title="label">
                <span class="sr-only">{{ label }}</span>
              </span>
            </span>
          </div>
          <NoticeButton v-if="notices.length" :notices="notices" />
        </div>
      </template>
      <template #link="{ href, label }">
        <RouterLink :to="href">
          {{ label }}
        </RouterLink>
      </template>
      <template #legend>
        <div class="header-legend">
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
      <component :is="Component" :key="pageRoute.fullPath" />
    </RouterView>
    <SpotPanel v-if="showSpotPanel" :history-ready="spotHistoryReady" :nodes="statusSnapshot" :show-source="!isMobile" :spots="recentSpots" />
    <SiteFooter />
  </div>
</template>
