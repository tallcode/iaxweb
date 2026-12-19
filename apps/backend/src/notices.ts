import type { AdminNoticesPage, Notice } from '@iaxweb/contracts'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { noticeSchema } from '@iaxweb/contracts'
import { isMissingFile } from './file-errors.js'

function loadNotices(file: string, warn: (message: string) => void): Notice[] {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(data))
      throw new TypeError('Expected an array of notices')
    const notices: Notice[] = []
    for (const [index, item] of data.entries()) {
      const result = noticeSchema.safeParse(item)
      if (result.success)
        notices.push({ ...result.data, id: result.data.id ?? randomUUID() })
      else
        warn(`Skipping invalid notice in ${file} at index ${index}`)
    }
    return notices
  }
  catch (error) {
    if (!isMissingFile(error))
      warn(`Unable to load ${file}: ${String(error)}`)
    return []
  }
}

function persistNotices(file: string, notices: Notice[]): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, `${JSON.stringify(notices, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, file)
  }
  catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

function newestFirst(a: Notice, b: Notice): number {
  return Date.parse(b.startAt) - Date.parse(a.startAt)
}

export class NoticeStore {
  private readonly file: string
  private timer: NodeJS.Timeout | undefined
  private page: AdminNoticesPage = { revision: randomUUID(), items: [] }

  constructor(root: string, private readonly publish: (notices: Notice[]) => void) {
    this.file = resolve(root, 'data/notices.json')
  }

  start(warn: (message: string) => void): void {
    const items = loadNotices(this.file, warn)
    this.page = { revision: randomUUID(), items: items.sort(newestFirst) }
    this.update()
  }

  list(): AdminNoticesPage {
    return this.page
  }

  save({ revision, items }: AdminNoticesPage): AdminNoticesPage | undefined {
    if (revision !== this.page.revision)
      return undefined
    // Only IDs already issued for this revision can identify an existing notice.
    const existing = new Set(this.page.items.map(item => item.id))
    const sorted = items.map(item => ({
      ...item,
      id: item.id && existing.has(item.id) ? item.id : randomUUID(),
    })).sort(newestFirst)
    persistNotices(this.file, sorted)
    this.page = { revision: randomUUID(), items: sorted }
    this.update()
    return this.page
  }

  stop(): void {
    clearTimeout(this.timer)
  }

  private update(): void {
    clearTimeout(this.timer)
    const now = Date.now()
    let next = Infinity
    const active: Notice[] = []
    for (const notice of this.page.items) {
      if (!notice.enabled)
        continue
      const start = Date.parse(notice.startAt)
      const end = notice.endAt ? Date.parse(notice.endAt) : Infinity
      if (start > now) {
        next = Math.min(next, start)
      }
      else if (end > now) {
        active.push(notice)
        next = Math.min(next, end)
      }
    }
    this.publish(active)
    if (Number.isFinite(next))
      this.timer = setTimeout(() => this.update(), Math.min(next - now, 2_147_483_647)).unref()
  }
}
