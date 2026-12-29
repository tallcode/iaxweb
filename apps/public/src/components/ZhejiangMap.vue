<script setup lang="ts">
import type { CountyShape } from '../services/map-geometry'
import { computed } from 'vue'
import { useMapInteraction } from '../composables/use-map-interaction'
import { MAP_HEIGHT, MAP_WIDTH, SIX_DIGIT_CELL_HEIGHT, SIX_DIGIT_LABEL_MIN_HEIGHT_PX, SIX_DIGIT_LATITUDE_STEP, SIX_DIGIT_LONGITUDE_STEP } from '../services/map-geometry'
import { createGridLabels, createGridPaths, createVisibleSixDigitGridLabels } from '../services/map-grid'

const props = defineProps<{
  countyShapes: CountyShape[]
  mapLoadState: 'loading' | 'failed' | 'ready'
  fitProvince?: boolean
}>()

const { canvasSize, renderedSize, isDragging, mapElement, viewport, canvasOffset, viewportViewBox, handleMapWheel, handlePointerDown, handlePointerMove, handlePointerEnd } = useMapInteraction(props.fitProvince)
const gridContext = computed(() => ({ size: canvasSize.value, offset: canvasOffset.value, viewport: viewport.value }))
const showSixDigitGridLabels = computed(() => SIX_DIGIT_CELL_HEIGHT * renderedSize.value.height / (canvasSize.value.height / viewport.value.zoom) > SIX_DIGIT_LABEL_MIN_HEIGHT_PX)
const visibleSixDigitGridLabels = computed(() => showSixDigitGridLabels.value ? createVisibleSixDigitGridLabels(gridContext.value) : [])
const sixDigitGridPaths = computed(() => createGridPaths(gridContext.value, SIX_DIGIT_LONGITUDE_STEP, SIX_DIGIT_LATITUDE_STEP))
const gridPaths = computed(() => createGridPaths(gridContext.value))
const gridLabels = computed(() => createGridLabels(gridContext.value))
const scale = computed(() => canvasSize.value.width / (renderedSize.value.width * viewport.value.zoom))
</script>

<template>
  <svg
    ref="mapElement"
    class="zhejiang-map"
    :class="{ 'is-dragging': isDragging, 'is-zoomed': viewport.zoom > 1 }"
    :viewBox="viewportViewBox"
    role="group"
    aria-label="浙江省县级行政区划地图，可使用鼠标滚轮缩放，放大后可拖动"
    @lostpointercapture.self="handlePointerEnd"
    @pointercancel="handlePointerEnd"
    @pointerdown="handlePointerDown"
    @pointerleave="handlePointerEnd"
    @pointermove="handlePointerMove"
    @pointerup="handlePointerEnd"
    @wheel="handleMapWheel"
  >
    <g class="maidenhead-grid maidenhead-grid-six" aria-label="Maidenhead 六位网格" aria-hidden="true">
      <path v-for="path in sixDigitGridPaths" :key="path" :d="path" />
    </g>
    <g class="maidenhead-grid" aria-label="Maidenhead 四位网格" aria-hidden="true">
      <path v-for="path in gridPaths" :key="path" :d="path" />
    </g>
    <path v-for="county in countyShapes" :key="county.gb" class="county-shape" :d="county.path" fill-rule="evenodd">
      <title>{{ county.name }}</title>
    </path>
    <slot name="overlay" />
    <g v-if="!showSixDigitGridLabels" class="maidenhead-grid-labels" aria-label="Maidenhead 四位网格文字" aria-hidden="true">
      <text v-for="label in gridLabels" :key="label.grid" :x="label.position[0]" :y="label.position[1]">
        {{ label.grid }}
      </text>
    </g>
    <g v-else class="maidenhead-grid-labels maidenhead-grid-labels-six" aria-label="Maidenhead 六位网格文字" aria-hidden="true">
      <text v-for="label in visibleSixDigitGridLabels" :key="label.grid" :x="label.position[0]" :y="label.position[1]">
        {{ label.grid }}
      </text>
    </g>
    <g class="county-boundaries" aria-hidden="true">
      <path v-for="county in countyShapes" :key="county.gb" class="county-boundary" :d="county.path" />
    </g>
    <text v-if="mapLoadState === 'loading'" class="map-state" :x="MAP_WIDTH / 2" :y="MAP_HEIGHT / 2" text-anchor="middle">
      正在加载地图…
    </text>
    <text v-else-if="mapLoadState === 'failed'" class="map-state" :x="MAP_WIDTH / 2" :y="MAP_HEIGHT / 2" text-anchor="middle">
      地图数据加载失败
    </text>
    <text v-else-if="mapLoadState === 'ready' && !countyShapes.length" class="map-state" :x="MAP_WIDTH / 2" :y="MAP_HEIGHT / 2" text-anchor="middle">
      暂无地图数据
    </text>
    <slot :scale="scale" />
  </svg>
</template>

<style>
.map-view {
  grid-area: topology;
  position: relative;
  display: grid;
  min-height: 0;
  padding: 0;
  overflow: hidden;
  background: radial-gradient(circle at 50% 45%, rgb(50 103 109 / 20%), transparent 45%);
  place-items: center;
}

.zhejiang-map {
  --maidenhead-grid-color: rgb(93 164 165 / 34%);

  width: 100%;
  height: 100%;
  touch-action: none;
}

.zhejiang-map.is-zoomed {
  cursor: grab;
}

.zhejiang-map.is-dragging {
  cursor: grabbing;
}

.maidenhead-grid {
  stroke: var(--maidenhead-grid-color);
  stroke-width: 0.8;
  vector-effect: non-scaling-stroke;
}

.maidenhead-grid-six {
  stroke: rgb(93 164 165 / 6%);
  stroke-width: 0.45;
}

.maidenhead-grid-labels {
  fill: var(--maidenhead-grid-color);
  font-size: 12px;
  font-weight: 600;
  pointer-events: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  text-anchor: middle;
}

.maidenhead-grid-labels-six {
  font-size: 1.4px;
}

.county-shape {
  fill: #35404d;
  fill-opacity: 0.86;
}

.county-boundary {
  fill: none;
  stroke: #687789;
  stroke-width: 1.35;
  vector-effect: non-scaling-stroke;
  pointer-events: none;
}

.repeater-marker {
  --marker-color: var(--status-offline);

  fill: var(--marker-color);
  stroke: var(--marker-color);
  stroke-opacity: 0.4;
  stroke-width: 4;
  outline: none;
  filter: drop-shadow(0 1px 1px rgb(66 39 8 / 75%));
  cursor: pointer;
  vector-effect: non-scaling-stroke;
  transition:
    fill 160ms ease,
    stroke 160ms ease;
}

.is-dragging .repeater-marker {
  cursor: grabbing;
}

.repeater-marker.online {
  --marker-color: var(--status-online);
}

.repeater-marker.local {
  --marker-color: var(--status-local);
}

.repeater-marker.remote {
  --marker-color: var(--status-remote);
}

.repeater-marker.system {
  --marker-color: var(--status-system);
}

.county-shape:hover {
  filter: brightness(1.2);
}

.map-state {
  margin: 0;
  color: #96a4b7;
  fill: #96a4b7;
  font-size: 0.82rem;
}
</style>
