import type { Geometry } from './map-geometry'
import { loadMapGeoJson } from './map-cache'
import { geometryPath } from './map-geometry'

export interface CoverageBand { dbm: number, fillOpacity: number, opacity: number, path: string }
interface CoverageFeature { geometry: Geometry, properties: { dbm: number } }

export function loadCoverageBands(url: URL): Promise<CoverageBand[] | undefined> {
  return loadMapGeoJson('coverage', url, parseBands)
}

function parseBands(text: string): CoverageBand[] {
  const { features } = JSON.parse(text) as { features: CoverageFeature[] }
  if (!features.length || features.some(feature => !Number.isFinite(feature.properties.dbm)))
    throw new Error('Invalid coverage layer')
  let previousOpacity = 0
  return features
    .sort((a, b) => a.properties.dbm - b.properties.dbm)
    .map(({ geometry, properties }, index, bands) => {
      const opacity = Math.max(0, 100 - 8 * (bands.length - 1 - index)) / 100
      // Contours nest. Account for the opacity already painted by weaker bands.
      const fillOpacity = (opacity - previousOpacity) / (1 - previousOpacity)
      previousOpacity = opacity
      return { dbm: properties.dbm, fillOpacity, opacity, path: geometryPath(geometry) }
    })
}
