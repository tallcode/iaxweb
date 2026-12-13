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

export interface RepeaterEvent {
  date: string
  description: string
}

export interface RepeaterPageData {
  list: RepeaterList
  events: RepeaterEvent[]
}

export const REPEATER_PAGE_TITLE = '浙江省业余无线电联网中继列表'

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

function readRepeaterList(data: unknown): RepeaterList | undefined {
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

export function parseRepeaterList(text: string): RepeaterList | undefined {
  try {
    return readRepeaterList(JSON.parse(text))
  }
  catch {
    return undefined
  }
}

function isRepeaterEvent(value: unknown): value is RepeaterEvent {
  return isRecord(value)
    && typeof value.date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(value.date)
    && typeof value.description === 'string'
    && value.description.trim().length > 0
}

export function parseRepeaterEvents(text: string): RepeaterEvent[] {
  try {
    const events: unknown = JSON.parse(text)
    return Array.isArray(events) ? events.filter(isRepeaterEvent) : []
  }
  catch {
    return []
  }
}

export function readRepeaterPageData(value: unknown): RepeaterPageData | undefined {
  if (!isRecord(value) || !Array.isArray(value.events))
    return undefined
  const list = readRepeaterList(value.list)
  if (list)
    return { list, events: value.events.filter(isRepeaterEvent) }
}
