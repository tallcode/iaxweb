import type { RepeaterEvent } from '@iaxweb/contracts'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { listRepeaters, parseNodeDefinitions, parseRepeaterEventsConfig, renderRepeaterPageData } from '@iaxweb/contracts/node'
import { loadEnv } from 'vite'

export function loadDevRepeaterData(warn: (message: string) => void, mode: string): string {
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
  const env = loadEnv(mode, fileURLToPath(new URL('../../../', import.meta.url)), 'AI_LLM_PUBLISH_SPOT')
  const spotsEnabled = env.AI_LLM_PUBLISH_SPOT !== 'false' && Object.values(definitions).some(node => node.AI)
  const spotMeta = spotsEnabled ? '<meta name="ai-spots" content="enabled">' : ''
  return spotMeta + renderRepeaterPageData(listRepeaters(definitions), events)
}
