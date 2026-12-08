import type { AdminCallsignSort, AdminCallsignsPage, AdminCallsignSummary, PersistedRecord, RadioSignal } from '@iaxweb/contracts'
import type { DatabaseSync } from 'node:sqlite'
import type { ManualReviewPatch, RecognitionRecord, RecordPage } from '../types.js'
import type { SqliteSpeakerStore } from './speaker-store.js'
import { hasCallerCallsign, NO_CALLSIGN, radioSignalsSchema } from '@iaxweb/contracts'
import { parseAudioQuality } from '../audio-quality.js'
import { nullableString, requiredNumber, requiredString } from './row-values.js'

const CALLSIGN_PAGE_SIZE = 50
const CALLSIGN_ACTIVITY_WEEK_MS = 7 * 24 * 60 * 60 * 1_000
const CALLSIGN_ORDERS = {
  recognitionCount: 'recognition_count DESC, last_seen_at DESC, caller ASC',
  reviewedCount: 'reviewed_count DESC, last_seen_at DESC, caller ASC',
  lastSeenAt: 'last_seen_at DESC, caller ASC',
  voicedMs: 'voiced_ms DESC, last_seen_at DESC, caller ASC',
} satisfies Record<AdminCallsignSort, string>

const SELECT_EFFECTIVE = `
  SELECT
    id,
    node_id,
    source_repeater_id,
    captured_at,
    duration_ms,
    voiced_ms,
    recognition,
    corrected,
    callsign,
    callsign_algorithm,
    signaling,
    audio_quality,
    manual_callsign,
    manual_recognition,
    reviewed,
    callee_callsign,
    manual_note,
    created_at,
    effective_callsign
`

// Manual fields override stored recognition evidence through the effective view.
export class SqliteRecordStore {
  constructor(
    private readonly database: DatabaseSync,
    private readonly speakers: Pick<SqliteSpeakerStore, 'prepareReviewedVoiceprint'>,
  ) {}

  insert(nodeId: string, record: RecognitionRecord): void {
    if (record.recognition === undefined)
      throw new Error('Cannot persist a segment without recognition text')

    this.database.prepare(`
      INSERT INTO ai_segments (
        id, node_id, source_repeater_id, captured_at, duration_ms, voiced_ms, recognition, corrected, audio_quality
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      nodeId,
      record.sourceRepeaterId ?? null,
      record.timestamp,
      record.durationMs,
      record.voicedMs,
      record.recognition,
      record.corrected ?? null,
      record.audioQuality ? JSON.stringify(record.audioQuality) : null,
    )
  }

  updateSignaling(id: string, signals: readonly RadioSignal[]): boolean {
    const validated = radioSignalsSchema.parse(signals)
    return Number(this.database.prepare('UPDATE ai_segments SET signaling = ? WHERE id = ?')
      .run(JSON.stringify(validated), id).changes) === 1
  }

  updateAutomaticCallsign(record: RecognitionRecord): boolean {
    const result = this.database.prepare(`
      UPDATE ai_segments
      SET callsign = ?, callsign_algorithm = ?
      WHERE id = ?
    `).run(
      record.callsign ?? null,
      record.callsign ? record.callsignAlgorithm ?? null : null,
      record.id,
    )
    return Number(result.changes) === 1
  }

  updateManualReview(id: string, patch: ManualReviewPatch, allowReviewed: boolean = true): boolean {
    const assignments: string[] = []
    const values: Array<number | string | null> = []
    if (patch.callsign !== undefined) {
      assignments.push('manual_callsign = ?')
      values.push(patch.callsign)
    }
    if (patch.recognition !== undefined) {
      assignments.push('manual_recognition = ?')
      values.push(patch.recognition?.trim() || null)
    }
    if (patch.reviewed !== undefined) {
      assignments.push('reviewed = ?')
      values.push(patch.reviewed ? 1 : 0)
    }
    if (patch.calleeCallsign !== undefined) {
      assignments.push('callee_callsign = ?')
      values.push(patch.calleeCallsign)
    }
    if (patch.note !== undefined) {
      assignments.push('manual_note = ?')
      values.push(patch.note)
    }
    if (assignments.length === 0)
      throw new Error('Manual review patch must contain at least one field')

    this.database.exec('BEGIN IMMEDIATE')
    try {
      const changed = Number(this.database.prepare(`
        UPDATE ai_segments SET ${assignments.join(', ')} WHERE id = ? ${allowReviewed ? '' : 'AND reviewed = 0'}
      `).run(...values, id).changes) === 1
      if (changed && (patch.reviewed === true || patch.callsign !== undefined)) {
        const updated = this.find(id)!
        if (updated.reviewed && !hasCallerCallsign(updated)) {
          this.database.exec('ROLLBACK')
          return false
        }
      }
      if (changed && patch.reviewed === true)
        this.speakers.prepareReviewedVoiceprint(id, true)
      this.database.exec('COMMIT')
      return changed
    }
    catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  find(id: string): PersistedRecord | undefined {
    const row = this.database.prepare(`${SELECT_EFFECTIVE} FROM ai_segments_effective WHERE id = ?`).get(id)
    return row ? mapRow(row) : undefined
  }

  delete(id: string, removeRecording: () => void): boolean {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const result = this.database.prepare('DELETE FROM ai_segments WHERE id = ?').run(id)
      if (Number(result.changes) === 0) {
        this.database.exec('ROLLBACK')
        return false
      }
      // Keep the database record when the recording cannot be removed.
      removeRecording()
      this.database.exec('COMMIT')
      return true
    }
    catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  list(page: number, pageSize: number, callsign?: string, editedOnly: boolean = false, reviewedOnly: boolean = false): RecordPage {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new Error('Invalid segment page')
    const conditions: string[] = []
    const parameters: string[] = []
    if (editedOnly)
      conditions.push('(manual_recognition IS NOT NULL OR manual_callsign IS NOT NULL OR callee_callsign IS NOT NULL)')
    if (reviewedOnly)
      conditions.push('reviewed = 1')
    if (callsign !== undefined) {
      conditions.push('substr(effective_callsign, -length(?)) = ? COLLATE NOCASE')
      parameters.push(callsign, callsign)
    }
    const whereClause = conditions.length === 0 ? '' : `WHERE ${conditions.join(' AND ')}`
    const totalRow = this.database.prepare(`
      SELECT COUNT(*) AS total
      FROM ai_segments_effective
      ${whereClause}
    `).get(...parameters)
    const total = requiredNumber(totalRow?.total)
    const rows = this.database.prepare(`
      ${SELECT_EFFECTIVE}
      FROM ai_segments_effective
      ${whereClause}
      ORDER BY captured_at DESC, id DESC
      LIMIT ? OFFSET ?
    `).all(...parameters, pageSize, (page - 1) * pageSize)
    return { items: rows.map(mapRow), page, pageSize, total }
  }

  listContaining(id: string, pageSize: number): RecordPage | undefined {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
      throw new Error('Invalid segment page')
    // Position and page rows must come from one snapshot. A recording arriving
    // between these reads must not move the target onto a different page.
    this.database.exec('BEGIN')
    try {
      const target = this.database.prepare('SELECT captured_at FROM ai_segments WHERE id = ?').get(id)
      if (!target) {
        this.database.exec('COMMIT')
        return undefined
      }
      const before = this.database.prepare(`
        SELECT COUNT(*) AS total FROM ai_segments
        WHERE (captured_at, id) > (?, ?)
      `).get(requiredString(target.captured_at), id)
      const page = Math.floor(requiredNumber(before?.total) / pageSize) + 1
      const result = this.list(page, pageSize)
      this.database.exec('COMMIT')
      return result
    }
    catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  listRecentCallsigns(endAt: string, requestedPage: number, sort: AdminCallsignSort): AdminCallsignsPage {
    const order = CALLSIGN_ORDERS[sort]
    const endMs = Date.parse(endAt)
    // Subtract calendar months in Shanghai time, clamping to the last day of the target month.
    const rows = this.database.prepare(`
      WITH recent_callers AS (
        SELECT
          UPPER(COALESCE(
            NULLIF(TRIM(manual_callsign, CHAR(9, 10, 11, 12, 13, 32)), ''),
            TRIM(callsign, CHAR(9, 10, 11, 12, 13, 32))
          )) AS caller,
          captured_at, reviewed, voiced_ms
        FROM ai_segments
        WHERE captured_at >= strftime('%Y-%m-%dT%H:%M:%fZ', :endAt, '+8 hours', '-3 months', 'floor', '-8 hours')
          AND captured_at <= :endAt
      ), summaries AS (
        SELECT caller, COUNT(*) AS recognition_count, SUM(reviewed) AS reviewed_count,
          MAX(captured_at) AS last_seen_at, SUM(voiced_ms) AS voiced_ms,
          MAX(captured_at >= :week1Start) AS active_week1,
          MAX(captured_at >= :week2Start AND captured_at < :week1Start) AS active_week2,
          MAX(captured_at >= :week3Start AND captured_at < :week2Start) AS active_week3,
          MAX(captured_at >= :week4Start AND captured_at < :week3Start) AS active_week4
        FROM recent_callers
        WHERE caller <> '' AND caller <> :noCallsign
        GROUP BY caller
      ), page_info AS (
        SELECT COUNT(*) AS total,
          MIN(:requestedPage, MAX(1, (COUNT(*) + ${CALLSIGN_PAGE_SIZE - 1}) / ${CALLSIGN_PAGE_SIZE})) AS page
        FROM summaries
      )
      SELECT paged.*, page_info.total, page_info.page
      FROM page_info
      LEFT JOIN (
        SELECT * FROM summaries
        ORDER BY ${order}
        LIMIT ${CALLSIGN_PAGE_SIZE}
        OFFSET (SELECT (page - 1) * ${CALLSIGN_PAGE_SIZE} FROM page_info)
      ) AS paged ON TRUE
      ORDER BY ${order}
    `).all({
      endAt,
      noCallsign: NO_CALLSIGN,
      requestedPage: BigInt(requestedPage),
      week1Start: new Date(endMs - CALLSIGN_ACTIVITY_WEEK_MS).toISOString(),
      week2Start: new Date(endMs - 2 * CALLSIGN_ACTIVITY_WEEK_MS).toISOString(),
      week3Start: new Date(endMs - 3 * CALLSIGN_ACTIVITY_WEEK_MS).toISOString(),
      week4Start: new Date(endMs - 4 * CALLSIGN_ACTIVITY_WEEK_MS).toISOString(),
    })
    // The left join keeps pagination metadata available when there are no callsigns.
    const items = rows.filter(row => row.caller !== null).map<AdminCallsignSummary>(row => ({
      callsign: requiredString(row.caller),
      recognitionCount: requiredNumber(row.recognition_count),
      reviewedCount: requiredNumber(row.reviewed_count),
      lastSeenAt: requiredString(row.last_seen_at),
      voicedMs: requiredNumber(row.voiced_ms),
      weeklyActivity: [
        requiredNumber(row.active_week1) === 1,
        requiredNumber(row.active_week2) === 1,
        requiredNumber(row.active_week3) === 1,
        requiredNumber(row.active_week4) === 1,
      ],
    }))
    return {
      items,
      page: requiredNumber(rows[0]?.page),
      pageSize: CALLSIGN_PAGE_SIZE,
      total: requiredNumber(rows[0]?.total),
    }
  }
}

function mapRow(row: Record<string, unknown>): PersistedRecord {
  return {
    calleeCallsign: nullableString(row.callee_callsign),
    callsign: nullableString(row.callsign),
    callsignAlgorithm: nullableString(row.callsign_algorithm),
    signaling: parseSignaling(row.signaling),
    audioQuality: parseAudioQuality(row.audio_quality),
    capturedAt: requiredString(row.captured_at),
    corrected: nullableString(row.corrected),
    createdAt: requiredString(row.created_at),
    durationMs: requiredNumber(row.duration_ms),
    effectiveCallsign: nullableString(row.effective_callsign),
    id: requiredString(row.id),
    manualCallsign: nullableString(row.manual_callsign),
    manualRecognition: nullableString(row.manual_recognition),
    manualNote: nullableString(row.manual_note),
    nodeId: requiredString(row.node_id),
    recognition: requiredString(row.recognition),
    reviewed: requiredNumber(row.reviewed) === 1,
    sourceRepeaterId: nullableString(row.source_repeater_id),
    voicedMs: requiredNumber(row.voiced_ms),
  }
}

function parseSignaling(value: unknown): readonly RadioSignal[] | null {
  if (typeof value !== 'string')
    return null
  try {
    const parsed = radioSignalsSchema.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  }
  catch { return null }
}
