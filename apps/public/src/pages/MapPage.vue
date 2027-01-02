<script setup lang="ts">
import type { CoverageBand } from '../services/map-coverage'
import { normalizeRepeaterName } from '@iaxweb/contracts'
import { storeToRefs } from 'pinia'
import { computed, shallowReactive } from 'vue'
import MapCoverageNotice from '../components/MapCoverageNotice.vue'
import ZhejiangMap from '../components/ZhejiangMap.vue'
import { useCountyMap } from '../composables/use-county-map'
import { mapRepeaterMarkers } from '../services/map-county-status'
import { loadCoverageBands } from '../services/map-coverage'
import { repeaterStateLabels, statusConnectionMessages } from '../services/status-presentation'
import { useStatusStore } from '../stores/status-store'

const { countyShapes, mapLoadState } = useCountyMap()
const { connectionState, statusSnapshot } = storeToRefs(useStatusStore())
const repeaterMarkers = computed(() => mapRepeaterMarkers(statusSnapshot.value, countyShapes.value).map(marker => ({
  ...marker,
  coverage: coverageTarget(marker.name, marker.key),
})))
const coveragePresets = ['BR5AI', 'BR5BB', 'BR5AF', 'BR5AO'].map(callsign => coverageTarget(callsign))
const visibleCallsigns = computed(() => new Set(Object.values(statusSnapshot.value)
  .filter(node => node.TYPE === 'REPEATER')
  .map(node => normalizeRepeaterName(node.NAME))))
const coverageButtons = computed(() => coveragePresets.filter(button => visibleCallsigns.value.has(button.key)))
interface CoverageTarget { key: string, name: string, callsign: string | undefined }
type CoverageLayer = { name: string } & ({ state: 'loading' | 'unavailable' | 'failed' } | { state: 'ready', bands: CoverageBand[] })

const activeCoverage = shallowReactive(new Set<string>())
const coverageLayers = shallowReactive(new Map<string, CoverageLayer>())
const availableLayers = computed(() => [...coverageLayers].filter(([key]) =>
  visibleCallsigns.value.has(key) || repeaterMarkers.value.some(marker => marker.coverage.key === key),
))
const visibleCoverage = computed(() => availableLayers.value.flatMap(([key, layer]) =>
  activeCoverage.has(key) && layer.state === 'ready' ? [{ callsign: key, bands: layer.bands }] : [],
))
const coverageScale = computed(() => visibleCoverage.value[0]?.bands)

function coverageTarget(name: string, fallbackKey = name): CoverageTarget {
  const normalized = normalizeRepeaterName(name)
  const callsign = /^[A-Z0-9][\w-]{0,31}$/.test(normalized) ? normalized : undefined
  return { key: callsign ?? fallbackKey, name, callsign }
}

async function toggleCoverage({ key, name, callsign }: CoverageTarget): Promise<void> {
  if (activeCoverage.delete(key))
    return
  activeCoverage.add(key)
  if (!callsign) {
    coverageLayers.set(key, { name, state: 'unavailable' })
    return
  }
  const state = coverageLayers.get(key)?.state
  if (state === 'ready' || state === 'loading')
    return
  coverageLayers.set(key, { name, state: 'loading' })
  try {
    const path = `/assets/coverage/${callsign}.geojson`
    const bands = await loadCoverageBands(new URL(path, import.meta.url))
    if (!bands) {
      coverageLayers.set(key, { name, state: 'unavailable' })
      return
    }
    coverageLayers.set(key, { name, state: 'ready', bands })
  }
  catch {
    coverageLayers.set(key, { name, state: 'failed' })
  }
}
</script>

<template>
  <main class="map-view" aria-label="浙江省县级行政区划地图">
    <ZhejiangMap :county-shapes="countyShapes" :map-load-state="mapLoadState" :class="{ 'has-coverage': visibleCoverage.length > 0 }">
      <template #overlay>
        <g v-for="layer in visibleCoverage" :key="layer.callsign" class="map-coverage-layer" :data-callsign="layer.callsign" aria-hidden="true">
          <path v-for="band in layer.bands" :key="band.dbm" :d="band.path" :fill-opacity="band.fillOpacity" fill-rule="evenodd" />
        </g>
      </template>
      <template #default="{ scale }">
        <g aria-label="中继状态">
          <circle
            v-for="marker in repeaterMarkers"
            :key="marker.key"
            class="repeater-marker"
            :class="marker.state"
            :cx="marker.center[0]"
            :cy="marker.center[1]"
            :r="6.5 * scale"
            role="button"
            :aria-label="`${marker.name} · ${repeaterStateLabels[marker.state]} · 覆盖预测`"
            :aria-pressed="activeCoverage.has(marker.coverage.key)"
            @click="toggleCoverage(marker.coverage)"
          >
            <title>{{ marker.name }} · {{ repeaterStateLabels[marker.state] }}</title>
          </circle>
        </g>
      </template>
    </ZhejiangMap>
    <div class="map-coverage-panel">
      <div v-if="coverageButtons.length" class="map-coverage-buttons" role="group" aria-label="中继覆盖预测">
        <span class="map-coverage-label" aria-hidden="true">覆盖预测</span>
        <button
          v-for="button in coverageButtons"
          :key="button.key"
          type="button"
          :aria-label="`${button.name} 覆盖预测`"
          :aria-pressed="activeCoverage.has(button.key)"
          @click="toggleCoverage(button)"
        >
          {{ button.name }}
        </button>
      </div>
      <p v-if="connectionState !== 'ready'" role="status">
        {{ statusConnectionMessages[connectionState] }}
      </p>
      <div v-if="coverageScale" class="map-coverage-scale" aria-label="预测信号强度">
        <span>{{ coverageScale[0]?.dbm }} dBm</span>
        <div class="map-coverage-swatches" aria-hidden="true">
          <i v-for="band in coverageScale" :key="band.dbm" :style="{ opacity: band.opacity }" />
        </div>
        <span>{{ coverageScale.at(-1)?.dbm }} dBm</span>
      </div>
      <MapCoverageNotice
        v-for="[key, layer] in availableLayers"
        :key="key"
        :name="layer.name"
        :state="activeCoverage.has(key) ? layer.state : 'inactive'"
      />
    </div>
  </main>
</template>

<style src="./MapPage.css"></style>
