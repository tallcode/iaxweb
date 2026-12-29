import type { CountyShape, FeatureCollection } from '../services/map-geometry'
import { onMounted, ref } from 'vue'
import zhejiangUrl from '../../assets/zhejiang.geojson?url'
import { loadMapGeoJson } from '../services/map-cache'
import { shapesFrom } from '../services/map-geometry'

export function useCountyMap() {
  const countyShapes = ref<CountyShape[]>([])
  const mapLoadState = ref<'failed' | 'loading' | 'ready'>('loading')

  onMounted(async () => {
    try {
      const shapes = await loadMapGeoJson('baseMap', zhejiangUrl, parseCountyShapes)
      if (!shapes)
        throw new Error('County map not found')
      countyShapes.value = shapes
      mapLoadState.value = 'ready'
    }
    catch { mapLoadState.value = 'failed' }
  })

  return { countyShapes, mapLoadState }
}

function parseCountyShapes(text: string): CountyShape[] {
  const data = JSON.parse(text) as FeatureCollection
  if (!Array.isArray(data?.features) || !data.features.length)
    throw new Error('Invalid map data')
  return shapesFrom(data)
}
