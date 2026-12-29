<script setup lang="ts">
import type { Geometry } from '../services/map-geometry'
import { normalizeRepeaterName } from '@iaxweb/contracts'
import { storeToRefs } from 'pinia'
import { computed, shallowReactive } from 'vue'
import MapCoverageNotice from '../components/MapCoverageNotice.vue'
import ZhejiangMap from '../components/ZhejiangMap.vue'
import { useCountyMap } from '../composables/use-county-map'
import { mapRepeaterMarkers } from '../services/map-county-status'
import { geometryPath } from '../services/map-geometry'
import { repeaterStateLabels, statusConnectionMessages } from '../services/status-presentation'
import { useStatusStore } from '../stores/status-store'

const { countyShapes, mapLoadState } = useCountyMap()
const { connectionState, statusSnapshot } = storeToRefs(useStatusStore())
const repeaterMarkers = computed(() => mapRepeaterMarkers(statusSnapshot.value, countyShapes.value).map(marker => ({
  ...marker,
  coverage: coverageTarget(marker.name, marker.key),
})))
const coverageButtons = ['BR5AI', 'BR5BB', 'BR5AF', 'BR5AO'].map(callsign => coverageTarget(callsign))
interface CoverageTarget { key: string, name: string, callsign: string | undefined }
interface CoverageBand { dbm: number, fillOpacity: number, opacity: number, path: string }
type CoverageLayer = { name: string } & ({ state: 'loading' | 'unavailable' | 'failed' } | { state: 'ready', bands: CoverageBand[] })

const activeCoverage = shallowReactive(new Set<string>())
const coverageLayers = shallowReactive(new Map<string, CoverageLayer>())
const visibleCoverage = computed(() => [...coverageLayers].flatMap(([key, layer]) =>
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
    const response = await fetch(new URL(path, import.meta.url))
    if (response.status === 404) {
      coverageLayers.set(key, { name, state: 'unavailable' })
      return
    }
    if (!response.ok)
      throw new Error(`Unable to load coverage: ${response.status}`)
    const data = await response.json() as { features: { geometry: Geometry, properties: { dbm: number } }[] }
    if (!data.features.length)
      throw new Error('Empty coverage layer')
    let previousOpacity = 0
    const bands = data.features
      .sort((a, b) => a.properties.dbm - b.properties.dbm)
      .map(({ geometry, properties }, index, bands) => {
        const opacity = Math.max(0, 100 - 8 * (bands.length - 1 - index)) / 100
        // Contours nest. Account for the opacity already painted by weaker bands.
        const fillOpacity = (opacity - previousOpacity) / (1 - previousOpacity)
        previousOpacity = opacity
        return { dbm: properties.dbm, fillOpacity, opacity, path: geometryPath(geometry) }
      })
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
      <div class="map-coverage-buttons" role="group" aria-label="中继覆盖预测">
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
        v-for="[key, layer] in coverageLayers"
        :key="key"
        :name="layer.name"
        :state="activeCoverage.has(key) ? layer.state : 'inactive'"
      />
    </div>
  </main>
</template>

<style src="./MapPage.css"></style>
