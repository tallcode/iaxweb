const ONE_DAY_SECONDS = 86_400
const ONE_YEAR_SECONDS = 365 * ONE_DAY_SECONDS

export const IMMUTABLE_ASSET_OPTIONS = { immutable: true, maxAge: ONE_YEAR_SECONDS * 1000 }
export const GEOJSON_CACHE_CONTROL = `public, max-age=${7 * ONE_DAY_SECONDS}, s-maxage=${ONE_YEAR_SECONDS}`
