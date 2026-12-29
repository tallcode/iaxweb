import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadMapGeoJson } from '../src/services/map-cache'

const baseMapUrl = 'https://cdn.example.test/assets/zhejiang.geojson'
const coverageUrl = 'https://cdn.example.test/assets/coverage/BR5AI.geojson'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('map Cache Storage', () => {
  it.each([
    { kind: 'baseMap', url: baseMapUrl, days: 30 },
    { kind: 'coverage', url: coverageUrl, days: 7 },
  ] as const)('keeps $kind for $days days from local write without extending on hits', async ({ kind, url, days }) => {
    const ttl = days * 24 * 60 * 60 * 1000
    const start = 1_800_000_000_000
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    const entries = new Map<string, Response>()
    const cache = {
      match: async (key: string) => entries.get(key)?.clone(),
      put: async (key: string, value: Response) => entries.set(key, value),
      delete: async (key: string) => entries.delete(key),
    }
    vi.stubGlobal('caches', { open: async () => cache })
    const fetch = vi.fn(async () => new Response('{"features":[]}', { headers: { Age: '5000000' } }))
    vi.stubGlobal('fetch', fetch)

    await loadMapGeoJson(kind, url, JSON.parse)
    now.mockReturnValue(start + ttl - 1)
    await loadMapGeoJson(kind, url, JSON.parse)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(entries.get(url)?.headers.get('X-Cached-At')).toBe(String(start))

    now.mockReturnValue(start + ttl)
    await loadMapGeoJson(kind, url, JSON.parse)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(entries.get(url)?.headers.get('X-Cached-At')).toBe(String(start + ttl))
  })

  it('keeps invalid and missing responses out of storage and tolerates failed writes', async () => {
    const put = vi.fn().mockRejectedValue(new Error('quota exceeded'))
    vi.stubGlobal('caches', { open: async () => ({ match: async () => undefined, put }) })
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('invalid JSON'))
      .mockResolvedValueOnce(new Response('{"features":[]}')))

    expect(await loadMapGeoJson('coverage', coverageUrl, JSON.parse)).toBeUndefined()
    await expect(loadMapGeoJson('coverage', coverageUrl, JSON.parse)).rejects.toThrow()
    expect(put).not.toHaveBeenCalled()
    expect(await loadMapGeoJson('coverage', coverageUrl, JSON.parse)).toEqual({ features: [] })
    expect(put).toHaveBeenCalledTimes(1)
  })
})
