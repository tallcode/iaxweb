import type { DatabaseSync } from 'node:sqlite'
import type { PublicRecordQueries } from '../ports.js'
import type { SpeechHour, StoredSpot } from '../types.js'
import { NO_CALLSIGN } from '@iaxweb/contracts'
import { nullableString, requiredNumber, requiredString } from './row-values.js'

export class SqlitePublicRecordQueries implements PublicRecordQueries {
  constructor(private readonly database: DatabaseSync) {}

  speechHours(startAt: string, endAt: string): SpeechHour[] {
    return this.database.prepare(`
      SELECT
        strftime('%Y-%m-%d', captured_at, '+8 hours') AS date,
        CAST(strftime('%H', captured_at, '+8 hours') AS INTEGER) AS hour,
        COUNT(*) AS count,
        SUM(voiced_ms) AS voiced_ms
      FROM ai_segments
      WHERE captured_at >= ? AND captured_at < ?
      GROUP BY date, hour
    `).all(startAt, endAt).map(row => ({
      count: requiredNumber(row.count),
      date: requiredString(row.date),
      hour: requiredNumber(row.hour),
      voicedMs: requiredNumber(row.voiced_ms),
    }))
  }

  recentSpots(limit: number = 30): StoredSpot[] {
    if (!Number.isInteger(limit) || limit < 1)
      throw new Error('Spot limit must be a positive integer')
    // Walk the capture index newest first and stop as soon as the initial
    // WebSocket history is full. The view already normalizes callsigns.
    const rows = this.database.prepare(`
      SELECT id, node_id, source_repeater_id, captured_at, effective_callsign
      FROM ai_segments_effective
      WHERE effective_callsign <> ?
      ORDER BY captured_at DESC, id DESC
    `).iterate(NO_CALLSIGN)
    const seen = new Set<string>()
    const spots: StoredSpot[] = []
    for (const row of rows) {
      const callsign = requiredString(row.effective_callsign)
      if (seen.has(callsign))
        continue
      seen.add(callsign)
      spots.push({
        at: requiredString(row.captured_at),
        callsign,
        id: requiredString(row.id),
        node: requiredString(row.node_id),
        source: nullableString(row.source_repeater_id),
      })
      if (spots.length === limit)
        break
    }
    return spots
  }
}
