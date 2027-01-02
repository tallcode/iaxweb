import type { NodeType, PublicNodeStatus } from '../index.js'
import { nodeLocationSchema } from '../schemas.js'

export interface NodeDefinition {
  AI?: boolean
  AUDIO?: boolean
  CONFIG_ORDER?: number
  FREQ?: string
  GB?: string
  LINK?: string[]
  LOCATION?: PublicNodeStatus['LOCATION']
  MODE?: string[]
  NAME?: string
  TEMPORARY?: boolean
  TYPE: NodeType
}

export type NodeDefinitions = Record<string, NodeDefinition>

export function parseNodeDefinitionsConfig(contents: string): NodeDefinitions {
  const definitions = parseNodeDefinitions(JSON.parse(contents))
  // JS enumerates integer keys numerically. Read just the top-level keys in
  // source order, consuming quoted strings whole so embedded braces are inert.
  let depth = 0
  let order = 0
  for (const [token] of contents.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    if (token === '{')
      depth++
    else if (token === '}')
      depth--
    else if (depth === 1)
      definitions[JSON.parse(token) as string]!.CONFIG_ORDER = order++
  }
  return definitions
}

export function parseNodeDefinitions(value: unknown): NodeDefinitions {
  if (!isRecord(value))
    throw new Error('config/nodes.json must contain a JSON object')

  const definitions: NodeDefinitions = {}
  for (const [node, rawDefinition] of Object.entries(value)) {
    if (!/^\d+$/.test(node) || !isRecord(rawDefinition))
      throw new Error(`config/nodes.json contains an invalid node: ${node}`)
    const type = rawDefinition.TYPE
    if (type !== 'HUB' && type !== 'REPEATER')
      throw new Error(`config/nodes.json node ${node} must use TYPE HUB or REPEATER`)
    const link = rawDefinition.LINK
    if (link !== undefined && (!Array.isArray(link) || !link.every(target => typeof target === 'string' && /^\d+$/.test(target))))
      throw new Error(`config/nodes.json node ${node} has an invalid LINK list`)
    const freq = rawDefinition.FREQ
    if (freq !== undefined && typeof freq !== 'string')
      throw new Error(`config/nodes.json node ${node} has an invalid FREQ`)
    const modes = rawDefinition.MODE
    if (modes !== undefined && (!Array.isArray(modes) || !modes.every(mode => typeof mode === 'string' && mode.trim().length > 0)))
      throw new Error(`config/nodes.json node ${node} must use a MODE array of non-empty strings`)
    const gb = rawDefinition.GB
    if (gb !== undefined && (typeof gb !== 'string' || !/^156\d{6}$/.test(gb)))
      throw new Error(`config/nodes.json node ${node} has an invalid GB`)
    const location = nodeLocationSchema.optional().safeParse(rawDefinition.LOCATION)
    if (!location.success)
      throw new Error(`config/nodes.json node ${node} must use a valid LOCATION with numeric lat and lon`)
    const name = rawDefinition.NAME
    if (name !== undefined && typeof name !== 'string')
      throw new Error(`config/nodes.json node ${node} has an invalid NAME`)
    const audio = rawDefinition.AUDIO
    if (audio !== undefined && typeof audio !== 'boolean')
      throw new Error(`config/nodes.json node ${node} has an invalid AUDIO`)
    const ai = rawDefinition.AI
    if (ai !== undefined && typeof ai !== 'boolean')
      throw new Error(`config/nodes.json node ${node} has an invalid AI`)
    const temporary = rawDefinition.TEMPORARY
    if (temporary !== undefined && typeof temporary !== 'boolean')
      throw new Error(`config/nodes.json node ${node} has an invalid TEMPORARY`)

    definitions[node] = {
      TYPE: type,
      ...(temporary !== undefined ? { TEMPORARY: temporary } : {}),
      ...(ai !== undefined ? { AI: ai } : {}),
      ...(audio !== undefined ? { AUDIO: audio } : {}),
      ...(link ? { LINK: [...link] } : {}),
      ...(freq ? { FREQ: freq } : {}),
      ...(gb ? { GB: gb } : {}),
      ...(location.data ? { LOCATION: location.data } : {}),
      ...(modes ? { MODE: modes.map(mode => mode.trim()) } : {}),
      ...(name ? { NAME: name } : {}),
    }
  }
  return definitions
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
