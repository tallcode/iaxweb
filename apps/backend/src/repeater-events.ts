import type { RepeaterEvent } from '../../public/src/repeater-data.js'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { z } from 'zod'

const repeaterEventsSchema = z.array(z.object({
  date: z.iso.date(),
  description: z.string().trim().min(1),
}))

export function loadRepeaterEvents(repositoryRoot: string): RepeaterEvent[] {
  const file = resolve(repositoryRoot, 'config/events.json')
  let contents: string
  try {
    contents = readFileSync(file, 'utf8')
  }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return []
    throw error
  }

  try {
    const events = repeaterEventsSchema.parse(JSON.parse(contents))
    return events.sort((left, right) => right.date.localeCompare(left.date))
  }
  catch (error) {
    throw new Error(`Invalid repeater events in ${file}`, { cause: error })
  }
}
