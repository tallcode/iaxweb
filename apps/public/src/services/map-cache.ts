const CACHE_NAME = 'iaxweb-map-v1'
const CACHED_AT = 'X-Cached-At'
const DAY_MS = 24 * 60 * 60 * 1000
const CACHE_TTL_MS = { baseMap: 30 * DAY_MS, coverage: 7 * DAY_MS }

export async function loadMapGeoJson<T>(kind: keyof typeof CACHE_TTL_MS, url: string | URL, parse: (text: string) => T): Promise<T | undefined> {
  let cache: Cache | undefined
  try {
    cache = await globalThis.caches?.open(CACHE_NAME)
    const cached = await cache?.match(url)
    if (cached) {
      // Count from the local write, independently of the CDN's Age.
      const writtenAt = Number(cached.headers.get(CACHED_AT))
      const age = Date.now() - writtenAt
      if (writtenAt > 0 && age >= 0 && age < CACHE_TTL_MS[kind])
        return parse(await cached.text())
      await cache?.delete(url)
    }
  }
  catch {
    // Unavailable storage and invalid entries fall back to the network.
  }

  const response = await fetch(url)
  if (response.status === 404)
    return undefined
  if (!response.ok)
    throw new Error(`Unable to load map data: ${response.status}`)

  const text = await response.text()
  const result = parse(text)
  if (cache && !/\bno-store\b/i.test(response.headers.get('cache-control') ?? '')) {
    try {
      await cache.put(url, new Response(text, {
        headers: { 'Content-Type': 'application/geo+json', [CACHED_AT]: String(Date.now()) },
      }))
    }
    catch {
      // Quota or permission failures must not prevent displaying the file.
    }
  }
  return result
}
