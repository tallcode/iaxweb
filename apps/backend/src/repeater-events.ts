import type { RepeaterEvent } from '@iaxweb/contracts'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseRepeaterEventsConfig } from '@iaxweb/contracts/node'
import { isMissingFile } from './file-errors.js'

export function loadRepeaterEvents(repositoryRoot: string): RepeaterEvent[] {
  const file = resolve(repositoryRoot, 'config/events.json')
  let contents: string
  try {
    contents = readFileSync(file, 'utf8')
  }
  catch (error) {
    if (isMissingFile(error))
      return []
    throw error
  }

  try {
    return parseRepeaterEventsConfig(contents)
  }
  catch (error) {
    throw new Error(`Invalid repeater events in ${file}`, { cause: error })
  }
}
