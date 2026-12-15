import type { AdminCallsignSort, AdminCallsignsPage, AdminCallsignSummary } from '@iaxweb/contracts'
import type { DatabaseSync } from 'node:sqlite'
import type { CallsignQueries } from '../ports.js'
import { NO_CALLSIGN } from '@iaxweb/contracts'
import { requiredNumber, requiredString } from './row-values.js'

const CALLSIGN_PAGE_SIZE = 50
const CALLSIGN_ACTIVITY_WEEK_MS = 7 * 24 * 60 * 60 * 1_000
const CALLSIGN_ORDERS = {
  recognitionCount: 'recognition_count DESC, last_seen_at DESC, caller ASC',
  reviewedCount: 'reviewed_count DESC, last_seen_at DESC, caller ASC',
  lastSeenAt: 'last_seen_at DESC, caller ASC',
  voicedMs: 'voiced_ms DESC, last_seen_at DESC, caller ASC',
} satisfies Record<AdminCallsignSort, string>

export class SqliteCallsignQueries implements CallsignQueries {
  constructor(private readonly database: DatabaseSync) {}

  listRecentCallsigns(endAt: string, requestedPage: number, sort: AdminCallsignSort): AdminCallsignsPage {
    const order = CALLSIGN_ORDERS[sort]
    const endMs = Date.parse(endAt)
    // Subtract calendar months in Shanghai time, clamping to the last day of the target month.
    const rows = this.database.prepare(`
      WITH summaries AS (
        SELECT effective_callsign AS caller, COUNT(*) AS recognition_count, SUM(reviewed) AS reviewed_count,
          MAX(captured_at) AS last_seen_at, SUM(voiced_ms) AS voiced_ms,
          MAX(captured_at >= :week1Start) AS active_week1,
          MAX(captured_at >= :week2Start AND captured_at < :week1Start) AS active_week2,
          MAX(captured_at >= :week3Start AND captured_at < :week2Start) AS active_week3,
          MAX(captured_at >= :week4Start AND captured_at < :week3Start) AS active_week4
        FROM ai_segments_effective
        WHERE captured_at >= strftime('%Y-%m-%dT%H:%M:%fZ', :endAt, '+8 hours', '-3 months', 'floor', '-8 hours')
          AND captured_at <= :endAt
          AND effective_callsign <> :noCallsign
        GROUP BY effective_callsign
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
