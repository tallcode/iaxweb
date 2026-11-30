export const REPEATER_PROPERTY_IDS = ['frequency', 'offset', 'tone'] as const

export interface RepeaterProperty {
  '@type': 'PropertyValue'
  'propertyID': typeof REPEATER_PROPERTY_IDS[number]
  'name': string
  'value': string
}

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
  return isRecord(value)
    && value['@type'] === 'PropertyValue'
    && typeof value.propertyID === 'string'
    && (REPEATER_PROPERTY_IDS as readonly string[]).includes(value.propertyID)
    && typeof value.name === 'string'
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
