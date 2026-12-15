import type { RepeaterEvent } from '@iaxweb/contracts'
import { existsSync, readFileSync } from 'node:fs'
import { listRepeaters, parseNodeDefinitions, parseRepeaterEventsConfig, renderRepeaterPageData } from '@iaxweb/contracts/node'

export function loadDevRepeaterData(warn: (message: string) => void): string {
  const eventsFile = new URL('../../../config/events.json', import.meta.url)
  const nodesFile = new URL('../../../config/nodes.json', import.meta.url)
  const definitions = existsSync(nodesFile) ? parseNodeDefinitions(JSON.parse(readFileSync(nodesFile, 'utf8'))) : {}
  let events: RepeaterEvent[] = []
  try {
    if (existsSync(eventsFile))
      events = parseRepeaterEventsConfig(readFileSync(eventsFile, 'utf8'))
  }
  catch (error) {
    warn(`Invalid repeater events in ${eventsFile.pathname}: ${String(error)}`)
  }
  return renderRepeaterPageData(listRepeaters(definitions), events)
}
