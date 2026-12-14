import type { Notice } from '@iaxweb/contracts'
import { readFileSync, unwatchFile, watchFile } from 'node:fs'
import { noticeSchema } from '@iaxweb/contracts'

function loadNotices(file: string, warn: (message: string) => void): Notice[] {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (!Array.isArray(data))
      throw new TypeError('Expected an array of notices')
    const notices: Notice[] = []
    for (const [index, item] of data.entries()) {
      const result = noticeSchema.safeParse(item)
      if (result.success)
        notices.push(result.data)
      else
        warn(`Skipping invalid notice in ${file} at index ${index}`)
    }
    return notices.sort((a, b) => Date.parse(b.startAt) - Date.parse(a.startAt))
  }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
      warn(`Unable to load ${file}: ${String(error)}`)
    return []
  }
}

export function watchNotices(file: string, publish: (notices: Notice[]) => void, warn: (message: string) => void): () => void {
  let notices: Notice[] = []
  let timer: NodeJS.Timeout | undefined

  function update(): void {
    clearTimeout(timer)
    const now = Date.now()
    let next = Infinity
    const active: Notice[] = []
    for (const notice of notices) {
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
    publish(active)
    if (Number.isFinite(next))
      timer = setTimeout(update, Math.min(next - now, 2_147_483_647)).unref()
  }

  function reload(): void {
    notices = loadNotices(file, warn)
    update()
  }

  // Watch the path so replacing or recreating the config also refreshes open pages.
  watchFile(file, { interval: 60_000, persistent: false }, reload)
  reload()
  return () => {
    unwatchFile(file, reload)
    clearTimeout(timer)
  }
}
