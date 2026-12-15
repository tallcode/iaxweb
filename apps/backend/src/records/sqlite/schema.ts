import type { DatabaseSync } from 'node:sqlite'
import { NO_CALLSIGN } from '@iaxweb/contracts'
import { SPEAKER_DIMENSIONS, SPEAKER_VERSION } from '../../ai/speaker/speaker-model.mjs'
import { SPEAKER_MAX_AUDIO_MS } from '../../ai/speaker/speaker-resources.js'

const EMBEDDING_CONSTRAINT = `speaker_embedding_${SPEAKER_DIMENSIONS}_float32`

// Keep persisted SQL names stable so existing recording history needs no rename migration.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS ai_segments (
    id                TEXT PRIMARY KEY,
    node_id           TEXT NOT NULL,
    source_repeater_id TEXT,
    captured_at       TEXT NOT NULL,
    duration_ms       INTEGER NOT NULL CHECK (duration_ms >= 0),
    voiced_ms         INTEGER NOT NULL CHECK (voiced_ms >= 0),

    recognition       TEXT NOT NULL,
    corrected         TEXT,
    callsign          TEXT COLLATE NOCASE,
    callsign_algorithm TEXT,
    signaling         TEXT,
    audio_quality     TEXT,

    manual_callsign   TEXT COLLATE NOCASE,
    manual_recognition TEXT,
    reviewed          INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1)),
    callee_callsign   TEXT COLLATE NOCASE,
    manual_note       TEXT,

    created_at        TEXT NOT NULL
                      DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`

// Trim ASCII whitespace, non-breaking spaces and full-width spaces in legacy
// rows. Only a manual N0CALL explicitly suppresses an automatic result.
const CALLSIGN_WHITESPACE = 'CHAR(9, 10, 11, 12, 13, 32, 160, 12288)'
const AUTOMATIC_CALLSIGN = `NULLIF(NULLIF(UPPER(TRIM(callsign, ${CALLSIGN_WHITESPACE})), ''), '${NO_CALLSIGN}')`
const MANUAL_CALLSIGN = `NULLIF(UPPER(TRIM(manual_callsign, ${CALLSIGN_WHITESPACE})), '')`
// SQLite matches a partial index by expression. Use the same predicate in
// record queries, since a view alias alone can force a full history scan.
export const EDITED_RECORD_CONDITION = `manual_recognition IS NOT NULL OR ${MANUAL_CALLSIGN} IS NOT NULL OR callee_callsign IS NOT NULL`
const EFFECTIVE_CALLSIGN = `COALESCE(${MANUAL_CALLSIGN}, ${AUTOMATIC_CALLSIGN})`

// Upgrade only the derived view and its matching expression index, inside
// the repository's initialization transaction. Raw evidence stays unchanged.
function initializeEffectiveCallsigns(database: DatabaseSync): void {
  const columns = database.prepare('PRAGMA table_info(ai_segments_effective)').all().map(row => row.name)
  if (columns.includes('normalized_manual_callsign'))
    return
  const legacyRisk = columns.includes('effective_risk_level')
    ? ', COALESCE(manual_risk_level, risk_level) AS effective_risk_level'
    : ''
  database.exec(`
    DROP VIEW IF EXISTS ai_segments_effective;
    DROP INDEX IF EXISTS ai_segments_effective_callsign_order;
    DROP INDEX IF EXISTS ai_segments_edited_order;
    CREATE VIEW ai_segments_effective AS
      SELECT *, ${EFFECTIVE_CALLSIGN} AS effective_callsign${legacyRisk},
        ${AUTOMATIC_CALLSIGN} AS normalized_callsign,
        ${MANUAL_CALLSIGN} AS normalized_manual_callsign
      FROM ai_segments;
  `)
}

const INDEXES = `
  CREATE INDEX IF NOT EXISTS ai_segments_capture_order
    ON ai_segments (captured_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS ai_segments_effective_callsign_order
    ON ai_segments (${EFFECTIVE_CALLSIGN} COLLATE NOCASE, captured_at DESC, id DESC);
  CREATE INDEX IF NOT EXISTS ai_segments_edited_order
    ON ai_segments (captured_at DESC, id DESC)
    WHERE ${EDITED_RECORD_CONDITION};
  CREATE INDEX IF NOT EXISTS ai_segments_reviewed_order
    ON ai_segments (captured_at DESC, id DESC) WHERE reviewed = 1;
`

export function initializeRecordSchema(database: DatabaseSync): void {
  database.exec(SCHEMA)
  const columns = new Set(database.prepare('PRAGMA table_info(ai_segments)').all().map(row => row.name))
  if (!columns.has('manual_recognition'))
    database.exec('ALTER TABLE ai_segments ADD COLUMN manual_recognition TEXT')
  if (!columns.has('reviewed'))
    database.exec('ALTER TABLE ai_segments ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1))')
  if (!columns.has('callsign_algorithm'))
    database.exec('ALTER TABLE ai_segments ADD COLUMN callsign_algorithm TEXT')
  if (!columns.has('signaling'))
    database.exec('ALTER TABLE ai_segments ADD COLUMN signaling TEXT')
  if (!columns.has('source_repeater_id'))
    database.exec('ALTER TABLE ai_segments ADD COLUMN source_repeater_id TEXT')
  initializeEffectiveCallsigns(database)
  database.exec(INDEXES)
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_segment_embeddings (
      record_id TEXT PRIMARY KEY REFERENCES ai_segments(id) ON DELETE CASCADE,
      version TEXT NOT NULL,
      dimensions INTEGER NOT NULL DEFAULT ${SPEAKER_DIMENSIONS} CHECK (dimensions = ${SPEAKER_DIMENSIONS}),
      status TEXT NOT NULL CHECK (status IN ('pending', 'ready', 'unavailable', 'failed')),
      embedding BLOB,
      reason TEXT,
      CONSTRAINT ${EMBEDDING_CONSTRAINT} CHECK (
        (status = 'ready' AND embedding IS NOT NULL AND typeof(embedding) = 'blob'
          AND length(embedding) = ${SPEAKER_DIMENSIONS * 4})
        OR (status != 'ready' AND embedding IS NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS ai_segment_embeddings_ready_version
      ON ai_segment_embeddings (version, record_id) WHERE status = 'ready';
    CREATE INDEX IF NOT EXISTS ai_segment_embeddings_pending
      ON ai_segment_embeddings (record_id) WHERE status = 'pending';
  `)
  // Retry only the old 20s/640MiB policy rejections. New-policy reasons are
  // distinct so restarts cannot repeatedly retry the same unavailable audio.
  database.prepare(`
    UPDATE ai_segment_embeddings SET status = 'pending', reason = NULL
    WHERE version = ? AND status = 'unavailable'
      AND reason IN ('audio_too_long', 'resource_limit')
      AND record_id IN (SELECT id FROM ai_segments WHERE reviewed = 1 AND duration_ms <= ?)
  `).run(SPEAKER_VERSION, SPEAKER_MAX_AUDIO_MS)
}
