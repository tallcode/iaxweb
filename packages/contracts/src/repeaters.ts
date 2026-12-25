import { z } from 'zod'

export const REPEATER_CALLSIGNS = ['BR5AI', 'BR5BB', 'BR5AD', 'BR5AF', 'BR5AO', 'BR5AR'] as const
export const REPEATER_PAGE_TITLE = '浙江省业余无线电联网中继列表'
export const REPEATER_NOTES = [
  '下行频率即用户电台的接收频率。上行频率（用户电台发射频率）= 下行频率 + 表中频差（保留正负号）。',
  'TSQ 表示 FM 收发均需启用亚音（CTCSS），亚音频率以表中标注为准。',
  '用 FM 接收 C4FM/FM 双模式中继时，启用接收亚音可避免接收机因 C4FM 信号而误开静噪门。',
] as const

export function formatRepeaterEventDate(date: string): string {
  const [year, month, day] = date.split('-')
  return `${year}年${month}月${day}日`
}

export function normalizeRepeaterName(name: string | undefined): string {
  return name?.trim().toUpperCase() ?? ''
}

export function nodesInConfigOrder<T extends { CONFIG_ORDER?: number | undefined }>(nodes: Record<string, T>) {
  return Object.entries(nodes).sort(([, a], [, b]) =>
    (a.CONFIG_ORDER ?? Number.MAX_SAFE_INTEGER) - (b.CONFIG_ORDER ?? Number.MAX_SAFE_INTEGER))
}

const propertyBase = z.object({ '@type': z.literal('PropertyValue'), 'name': z.string() })
const repeaterPropertySchema = z.union([
  propertyBase.extend({ propertyID: z.enum(['frequency', 'offset', 'tone']), value: z.string() }),
  propertyBase.extend({ propertyID: z.literal('mode'), value: z.array(z.string()) }),
])

const repeaterSchema = z.object({
  '@type': z.literal('Place'),
  'name': z.string(),
  'description': z.string(),
  'additionalProperty': z.array(repeaterPropertySchema),
})

const repeaterListSchema = z.object({
  '@context': z.literal('https://schema.org'),
  '@type': z.literal('ItemList'),
  'name': z.string(),
  'itemListElement': z.array(z.unknown()).transform(rows => validRows(rows, repeaterSchema)),
})

export const repeaterEventSchema = z.object({
  date: z.iso.date(),
  description: z.string().trim().min(1),
})

export type RepeaterEvent = z.output<typeof repeaterEventSchema>
export type RepeaterProperty = z.output<typeof repeaterPropertySchema>
export type RepeaterList = z.output<typeof repeaterListSchema>

export interface SiteLayout {
  header: string
  footer: string
  styles: string
}

// An invalid entry in embedded metadata should not hide the rest of the page.
function validRows<T>(rows: unknown[], schema: z.ZodType<T>): T[] {
  return rows.flatMap((row) => {
    const result = schema.safeParse(row)
    return result.success ? [result.data] : []
  })
}

export function parseRepeaterList(text: string): RepeaterList | undefined {
  try {
    return repeaterListSchema.parse(JSON.parse(text))
  }
  catch {
    return undefined
  }
}

export function parseRepeaterEvents(text: string): RepeaterEvent[] {
  try {
    const events: unknown = JSON.parse(text)
    return Array.isArray(events) ? validRows(events, repeaterEventSchema) : []
  }
  catch {
    return []
  }
}
