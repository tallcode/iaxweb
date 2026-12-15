import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { RecordRepository } from '../../src/records/record-repository.js'
import { RecordingStore } from '../../src/records/recording-store.js'
import { RecordReviewService } from '../../src/records/review-service.js'
import { SqliteRecordStore } from '../../src/records/sqlite/record-store.js'
import { initializeRecordSchema } from '../../src/records/sqlite/schema.js'

const record = { id: 'aabbcc', timestamp: '2026-12-10T08:00:00.000Z', recognition: 'test', durationMs: 1000, voicedMs: 900 }
const wav = Uint8Array.from([82, 73, 70, 70])

function setup(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'iaxweb-recording-deletion-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const recordings = new RecordingStore(root)
  const path = recordings.save(record.id, record.timestamp, wav)
  return { recordings, path, pending: join(root, '.pending-deletions'), databaseFile: join(root, 'records.sqlite') }
}

test('a deferred SQLite error at COMMIT restores the WAV and does not publish a removal', (t) => {
  const { path, pending, recordings } = setup(t)
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  initializeRecordSchema(db)
  const repository = new SqliteRecordStore(db, { prepareReviewedVoiceprint: () => false })
  repository.insert('1900', record)
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE protected_records (id TEXT REFERENCES ai_segments(id) DEFERRABLE INITIALLY DEFERRED);
    INSERT INTO protected_records SELECT id FROM ai_segments;
  `)
  const publishReview = t.mock.fn()
  const reviews = new RecordReviewService(repository, recordings, { publishReview })
  assert.throws(() => reviews.delete(record.id), /FOREIGN KEY constraint failed/)
  assert.ok(repository.find(record.id))
  assert.deepEqual(new Uint8Array(readFileSync(path)), wav)
  assert.deepEqual(readdirSync(pending), [])
  assert.equal(publishReview.mock.callCount(), 0)
})

test('reopening restores an uncommitted deletion and leaves unrelated files untouched', (t) => {
  const { databaseFile, recordings, path, pending } = setup(t)
  const repository = new RecordRepository(databaseFile)
  repository.insert('1900', record)
  recordings.stageRemoval(repository.find(record.id)!)
  repository.close()
  assert.equal(existsSync(path), false)
  writeFileSync(join(pending, 'unrelated.wav'), wav)
  const reopened = new RecordRepository(databaseFile, recordings)
  t.after(() => reopened.close())
  assert.deepEqual(new Uint8Array(readFileSync(path)), wav)
  assert.deepEqual(readdirSync(pending), ['unrelated.wav'])
})

for (const reuseId of [false, true]) {
  test(`recovery finishes committed deletions ${reuseId ? 'after ID reuse' : 'with no remaining row'}`, (t) => {
    const { databaseFile, recordings, path, pending } = setup(t)
    const repository = new RecordRepository(databaseFile)
    repository.insert('1900', record)
    const publishReview = t.mock.fn()
    t.mock.method(console, 'warn', () => {})
    const reviews = new RecordReviewService(repository, {
      stageRemoval(current) {
        const staged = recordings.stageRemoval(current)!
        return {
          ...staged,
          commit() {
            throw new Error('cleanup failed')
          },
        }
      },
    }, { publishReview })
    reviews.delete(record.id)
    assert.equal(publishReview.mock.callCount(), 1)
    assert.equal(repository.find(record.id), undefined)
    assert.equal(existsSync(path), false)
    assert.equal(readdirSync(pending).length, 1)
    if (reuseId)
      repository.insert('1900', { ...record, timestamp: '2026-12-10T08:10:00.000Z' })
    repository.close()
    const reopened = new RecordRepository(databaseFile, recordings)
    t.after(() => reopened.close())
    assert.equal(existsSync(path), false)
    assert.deepEqual(readdirSync(pending), [])
  })
}

test('rollback refuses to overwrite a replacement WAV', (t) => {
  const { recordings, path, pending } = setup(t)
  const staged = recordings.stageRemoval({ id: record.id, capturedAt: record.timestamp, createdAt: record.timestamp })!
  const replacement = Uint8Array.of(1, 2, 3)
  recordings.save(record.id, record.timestamp, replacement)
  assert.throws(() => staged.rollback(), /Refusing to overwrite/)
  assert.deepEqual(new Uint8Array(readFileSync(path)), replacement)
  assert.deepEqual(new Uint8Array(readFileSync(join(pending, readdirSync(pending)[0]!))), wav)
})
