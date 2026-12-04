const REPEATER_DETAIL_IDS = ['frequency', 'offset', 'tone'] as const

export type RepeaterProperty = {
  '@type': 'PropertyValue'
  'name': string
} & (
  | { propertyID: typeof REPEATER_DETAIL_IDS[number], value: string }
  | { propertyID: 'mode', value: string[] }
)

interface Repeater {
  '@type': 'Place'
  'name': string
  'description': string
  'additionalProperty': RepeaterProperty[]
}

export interface RepeaterList {
  '@context': 'https://schema.org'
  '@type': 'ItemList'
  'name': string
  'itemListElement': Repeater[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isRepeaterProperty(value: unknown): value is RepeaterProperty {
  if (!isRecord(value) || value['@type'] !== 'PropertyValue' || typeof value.name !== 'string')
    return false
  if (value.propertyID === 'mode')
    return Array.isArray(value.value) && value.value.every(mode => typeof mode === 'string')
  return typeof value.propertyID === 'string'
    && (REPEATER_DETAIL_IDS as readonly string[]).includes(value.propertyID)
    && typeof value.value === 'string'
}

function isRepeater(value: unknown): value is Repeater {
  return isRecord(value)
    && value['@type'] === 'Place'
    && typeof value.name === 'string'
    && typeof value.description === 'string'
    && Array.isArray(value.additionalProperty)
    && value.additionalProperty.every(isRepeaterProperty)
}

export function parseRepeaterList(text: string): RepeaterList | undefined {
  try {
    const data: unknown = JSON.parse(text)
    if (isRecord(data)
      && data['@context'] === 'https://schema.org'
      && data['@type'] === 'ItemList'
      && typeof data.name === 'string'
      && Array.isArray(data.itemListElement)) {
      return {
        '@context': data['@context'],
        '@type': data['@type'],
        'name': data.name,
        'itemListElement': data.itemListElement.filter(isRepeater),
      }
    }
  }
  catch {
    return undefined
  }
}
