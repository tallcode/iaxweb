import type { PersistedRecord } from '@iaxweb/contracts'
import { createHash } from 'node:crypto'
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isMissingFile } from '../file-errors.js'

type RecordingIdentity = Pick<PersistedRecord, 'id' | 'capturedAt' | 'createdAt'>

export interface StagedRecordingRemoval {
  commit: () => void
  rollback: () => void
}

// A reused ID can refer to a different recording, even on the same UTC day.
function pendingName(record: RecordingIdentity): string {
  const identity = createHash('sha256').update(JSON.stringify([record.id, record.capturedAt, record.createdAt])).digest('hex')
  return `${record.id}.${identity}.wav`
}

function restoreRecording(staged: string, path: string): void {
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw new Error(`Refusing to overwrite recording: ${path}`)
  mkdirSync(dirname(path), { recursive: true })
  renameSync(staged, path)
}

export function recordingPath(directory: string, id: string, capturedAt: string): string {
  const recordedAt = new Date(capturedAt)
  if (Number.isNaN(recordedAt.getTime()))
    throw new RangeError(`Invalid segment timestamp: ${capturedAt}`)
  if (!validSegmentId(id))
    throw new Error(`Invalid segment id: ${id}`)
  const day = recordedAt.toISOString().slice(0, 10).replaceAll('-', '')
  return join(directory, day, `${id}.wav`)
}

// The date directory is UTC, matching the timestamp stored in SQLite.
export class RecordingStore {
  private readonly rootDirectory: string
  private readonly pendingDirectory: string

  constructor(rootDirectory: string) {
    this.rootDirectory = resolve(rootDirectory)
    this.pendingDirectory = join(this.rootDirectory, '.pending-deletions')
  }

  async has(id: string, capturedAt: string): Promise<boolean> {
    if (!validSegmentId(id) || !Number.isFinite(Date.parse(capturedAt)))
      return false
    try {
      return (await stat(recordingPath(this.rootDirectory, id, capturedAt))).isFile()
    }
    catch (error) {
      if (isMissingFile(error))
        return false
      throw error
    }
  }

  async read(id: string, capturedAt: string): Promise<Uint8Array> {
    return readFile(recordingPath(this.rootDirectory, id, capturedAt))
  }

  remove(id: string, capturedAt: string): void {
    const path = recordingPath(this.rootDirectory, id, capturedAt)
    try {
      unlinkSync(path)
    }
    catch (error) {
      if (!isMissingFile(error))
        throw error
    }
  }

  stageRemoval(record: RecordingIdentity): StagedRecordingRemoval | undefined {
    const path = recordingPath(this.rootDirectory, record.id, record.capturedAt)
    const file = lstatSync(path, { throwIfNoEntry: false })
    if (!file)
      return undefined
    if (!file.isFile())
      throw new Error(`Expected a regular recording file: ${path}`)

    mkdirSync(this.pendingDirectory, { recursive: true, mode: 0o700 })
    if (!lstatSync(this.pendingDirectory).isDirectory())
      throw new Error(`Invalid recording deletion directory: ${this.pendingDirectory}`)
    const staged = join(this.pendingDirectory, pendingName(record))
    if (lstatSync(staged, { throwIfNoEntry: false }))
      throw new Error(`Recording deletion already pending: ${staged}`)
    // The quarantine lives on the recording volume so a move is atomic.
    renameSync(path, staged)
    return {
      commit: () => unlinkSync(staged),
      rollback: () => restoreRecording(staged, path),
    }
  }

  recoverRemovals(find: (id: string) => RecordingIdentity | undefined): void {
    if (!lstatSync(this.pendingDirectory, { throwIfNoEntry: false })?.isDirectory())
      return
    for (const entry of readdirSync(this.pendingDirectory, { withFileTypes: true })) {
      const id = /^([a-f0-9-]+)\.[a-f0-9]{64}\.wav$/i.exec(entry.name)?.[1]
      if (!id || !entry.isFile())
        continue
      const staged = join(this.pendingDirectory, entry.name)
      try {
        const record = find(id)
        if (record && entry.name === pendingName(record))
          restoreRecording(staged, recordingPath(this.rootDirectory, id, record.capturedAt))
        else
          unlinkSync(staged)
      }
      catch (error) {
        console.warn(`Unable to reconcile pending recording deletion ${entry.name}:`, error)
      }
    }
  }

  save(id: string, capturedAt: string, wav: Uint8Array): string {
    const path = recordingPath(this.rootDirectory, id, capturedAt)
    mkdirSync(dirname(path), { recursive: true })
    const file = openSync(path, 'wx')
    try {
      try {
        writeFileSync(file, wav)
      }
      finally { closeSync(file) }
    }
    catch (error) {
      try {
        this.remove(id, capturedAt)
      }
      catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Failed to write WAV and remove the incomplete file')
      }
      throw error
    }
    return path
  }
}

function validSegmentId(id: string): boolean {
  return /^[0-9a-f-]+$/i.test(id)
}
