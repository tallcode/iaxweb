<script setup lang="ts">
import { computed } from 'vue'
import ZhejiangMap from '../components/ZhejiangMap.vue'
import { useCountyMap } from '../composables/use-county-map'

const labelPositions = {
  left: { 'x': -10, 'text-anchor': 'end' },
  right: { 'x': 10, 'text-anchor': 'start' },
  above: { 'y': -16, 'text-anchor': 'middle' },
  below: { 'y': 16, 'text-anchor': 'middle' },
}

interface Station {
  callsign: string
  city: string
  county: string
  centerCounty?: string
  label?: keyof typeof labelPositions
  dy?: number
}

// Locations in the list are approximate. Use the county centers, separating the two Haining markers visually.
const stations: Station[] = [
  { callsign: 'BR5AI', city: '杭州', county: '西湖区', label: 'left' },
  { callsign: 'BR5HA', city: '杭州', county: '临安区', label: 'left' },
  { callsign: 'BR5AC', city: '宁波', county: '余姚市', label: 'left' },
  { callsign: 'BR5AQ', city: '宁波', county: '鄞州区', label: 'below' },
  { callsign: 'BR5BB', city: '宁波', county: '海曙区', label: 'left' },
  { callsign: 'BR5BD', city: '宁波', county: '北仑区' },
  { callsign: 'BR5BH', city: '宁波', county: '象山县' },
  { callsign: 'BR5AT', city: '温州', county: '乐清市' },
  { callsign: 'BR5BC', city: '温州', county: '市区', centerCounty: '鹿城区', label: 'left' },
  { callsign: 'BR5BI', city: '绍兴', county: '嵊州市', label: 'left' },
  { callsign: 'BR5AF', city: '嘉兴', county: '海宁市', label: 'left', dy: -8 },
  { callsign: 'BR5AR', city: '嘉兴', county: '平湖市' },
  { callsign: 'BR5AO', city: '嘉兴', county: '海盐县' },
  { callsign: 'BR5EB', city: '嘉兴', county: '海宁市', label: 'left', dy: 8 },
  { callsign: 'BR5BF', city: '嘉兴', county: '桐乡市', label: 'above' },
  { callsign: 'BR5AD', city: '金华', county: '婺城区', label: 'left' },
  { callsign: 'BR5AE', city: '衢州', county: '市区', centerCounty: '柯城区', label: 'left' },
  { callsign: 'BR5AP', city: '台州', county: '临海市' },
  { callsign: 'BR5AV', city: '台州', county: '路桥区' },
  { callsign: 'BR5AU', city: '台州', county: '天台县', label: 'left' },
  { callsign: 'BR5AA', city: '丽水', county: '莲都区', label: 'left' },
]

const { countyShapes, mapLoadState } = useCountyMap()
const markers = computed(() => {
  const centers = new Map(countyShapes.value.map(county => [county.name, county.center]))
  return stations.flatMap((station) => {
    const center = centers.get(station.centerCounty ?? station.county)
    return center ? [{ ...station, center }] : []
  })
})
</script>

<template>
  <main class="map-view map-all" aria-label="浙江省业余无线电中继台地图">
    <ZhejiangMap v-slot="{ scale }" :county-shapes="countyShapes" :map-load-state="mapLoadState" fit-province>
      <g
        v-for="marker in markers"
        :key="marker.callsign"
        class="station"
        :transform="`translate(${marker.center}) scale(${Math.min(scale, 1.65)}) translate(0 ${marker.dy ?? 0})`"
        role="img"
        :aria-label="`${marker.callsign} · ${marker.city}${marker.county}`"
      >
        <title>{{ marker.city }}{{ marker.county }}</title>
        <circle class="repeater-marker" r="5.5" />
        <text v-bind="labelPositions[marker.label ?? 'right']" dominant-baseline="central">
          {{ marker.callsign }}
        </text>
      </g>
    </ZhejiangMap>
  </main>
</template>

<style scoped>
:global(#app) {
  background: var(--site-background);
}

.map-all {
  height: 100vh;
  height: 100dvh;
}

.station {
  user-select: none;
}

.station .repeater-marker {
  --marker-color: var(--status-online);

  cursor: inherit;
}

.station text {
  fill: #edf5fb;
  stroke: #101823;
  stroke-width: 3px;
  stroke-linejoin: round;
  paint-order: stroke;
  font:
    700 13px ui-monospace,
    monospace;
}
</style>
