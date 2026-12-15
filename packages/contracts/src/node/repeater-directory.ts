import type { RepeaterEvent, RepeaterList, RepeaterProperty } from '../repeaters.js'
import type { NodeDefinitions } from './definitions.js'
import { normalizeRepeaterName, REPEATER_CALLSIGNS, REPEATER_PAGE_TITLE, repeaterEventSchema } from '../repeaters.js'

export interface RepeaterInfo {
  name: string
  frequency: string
  offset: string
  tone: string
  modes: string[]
}

const REPEATER_ORDER = new Map<string, number>(REPEATER_CALLSIGNS.map((callsign, index) => [callsign, index]))

export function listRepeaters(definitions: NodeDefinitions): RepeaterInfo[] {
  return Object.entries(definitions)
    .filter(([, definition]) => definition.TYPE === 'REPEATER')
    .map(([nodeId, definition]) => ({
      name: definition.NAME?.trim() || `节点 ${nodeId}`,
      ...parseRepeaterFrequency(definition.FREQ),
      modes: definition.MODE ?? [],
    }))
    .sort((left, right) => {
      const leftRank = REPEATER_ORDER.get(normalizeRepeaterName(left.name)) ?? REPEATER_ORDER.size
      const rightRank = REPEATER_ORDER.get(normalizeRepeaterName(right.name)) ?? REPEATER_ORDER.size
      return leftRank - rightRank
    })
}

export function renderRepeaterListData(repeaters: RepeaterInfo[], includeMode = false): string {
  const list: RepeaterList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    'name': REPEATER_PAGE_TITLE,
    'itemListElement': repeaters.map(({ name, frequency, offset, tone, modes }) => {
      const additionalProperty: RepeaterProperty[] = [
        { '@type': 'PropertyValue', 'propertyID': 'frequency', 'name': '工作频率', 'value': frequency },
        { '@type': 'PropertyValue', 'propertyID': 'offset', 'name': '频差', 'value': offset },
        { '@type': 'PropertyValue', 'propertyID': 'tone', 'name': '亚音', 'value': tone },
      ]
      if (includeMode)
        additionalProperty.push({ '@type': 'PropertyValue', 'propertyID': 'mode', 'name': '模式', 'value': modes })

      return {
        '@type': 'Place',
        'name': name,
        'description': `频率 ${frequency}，频差 ${offset}，亚音 ${tone}${includeMode ? `，模式 ${modes.join('/') || '未配置'}` : ''}`,
        additionalProperty,
      }
    }),
  }
  return renderJsonScript('repeater-list-data', 'application/ld+json', list)
}

export function renderRepeaterPageData(repeaters: RepeaterInfo[], events: readonly RepeaterEvent[] = []): string {
  return `${renderRepeaterListData(repeaters, true)}\n  ${renderJsonScript('repeater-events-data', 'application/json', events)}`
}

function renderJsonScript(id: string, type: string, data: RepeaterList | readonly RepeaterEvent[]): string {
  const json = JSON.stringify(data).replaceAll('<', '\\u003c')
  return `<script type="${type}" id="${id}">${json}</script>`
}

function parseRepeaterFrequency(value = ''): Pick<RepeaterInfo, 'frequency' | 'offset' | 'tone'> {
  const [frequency, offset, ...tones] = value
    .replace(/(\d)(MHz|Hz)\b/gi, '$1 $2')
    .replace(/\b(TSQ|CTCSS|DCS)(?=\d)/gi, '$1 ')
    .split('/')
    .map(field => field.trim())

  return {
    frequency: frequency || '未配置',
    offset: offset || '未配置',
    tone: tones.filter(Boolean).join('/') || '未配置',
  }
}

// Configuration must be valid as a whole, in contrast to embedded page metadata.
export function parseRepeaterEventsConfig(contents: string): RepeaterEvent[] {
  const events = repeaterEventSchema.array().parse(JSON.parse(contents))
  return events.sort((left, right) => right.date.localeCompare(left.date))
}
