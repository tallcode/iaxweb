import type { RepeaterEvent } from '../src/repeater-data.js'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseNodeDefinitions } from '../../backend/src/allmon3/definitions.js'
import { listRepeaters, renderRepeaterPageData } from '../../backend/src/http/repeater-directory.js'
import { loadRepeaterEvents } from '../../backend/src/repeater-events.js'

export function loadDevRepeaterData(warn: (message: string) => void): string {
  const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url))
  const nodesFile = new URL('../../../config/nodes.json', import.meta.url)
  const definitions = existsSync(nodesFile) ? parseNodeDefinitions(JSON.parse(readFileSync(nodesFile, 'utf8'))) : {}
  let events: RepeaterEvent[] = []
  try {
    events = loadRepeaterEvents(repositoryRoot)
  }
  catch (error) {
    warn(String(error))
  }
  return renderRepeaterPageData(listRepeaters(definitions), events)
}
