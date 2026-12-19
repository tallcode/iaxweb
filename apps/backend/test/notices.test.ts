import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { noticeSchema } from '@iaxweb/contracts'
import { NoticeStore } from '../src/notices.js'

const notice = { title: '中继维护', content: '恢复时间待定。', startAt: '2026-12-13T00:00:00+08:00' }

test('notices with omitted, empty or null end times have no expiry', () => {
  for (const input of [notice, { ...notice, endAt: '' }, { ...notice, endAt: null }])
    assert.equal(noticeSchema.parse(input).endAt, undefined)
})

test('explicit notice end times must be valid and later than the start', () => {
  const later = '2026-12-14T00:00:00+08:00'
  assert.equal(noticeSchema.parse({ ...notice, endAt: later }).endAt, later)
  for (const endAt of ['invalid', false, 0, notice.startAt, '2026-12-12T00:00:00+08:00'])
    assert.equal(noticeSchema.safeParse({ ...notice, endAt }).success, false)
})

test('notice edits persist before publishing and only enabled notices follow the display schedule', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'iaxweb-notices-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  const start = Date.parse(notice.startAt)
  context.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: start - 1000 })
  const frames: string[][] = []
  const store = new NoticeStore(root, items => frames.push(items.map(item => item.title)))
  context.after(() => store.stop())
  store.start(assert.fail)
  const initial = store.list()
  const scheduled = noticeSchema.parse({ ...notice, endAt: new Date(start + 1000).toISOString() })
  assert.equal(scheduled.enabled, true)
  const disabled = { ...scheduled, enabled: false, title: '停用' }
  const saved = store.save({ revision: initial.revision, items: [scheduled, disabled] })
  assert.ok(saved)
  assert.match(saved.items[0]!.id!, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.notEqual(saved.items[0]!.id, saved.items[1]!.id)
  assert.equal(store.save(initial), undefined)
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'data/notices.json'), 'utf8')), saved.items)
  assert.deepEqual(frames.at(-1), [])
  context.mock.timers.tick(1000)
  assert.deepEqual(frames.at(-1), [notice.title])
  context.mock.timers.tick(1000)
  assert.deepEqual(frames.at(-1), [])
  const active = noticeSchema.parse({ ...notice, id: saved.items[0]!.id })
  const updated = store.save({ revision: saved.revision, items: [active] })
  assert.ok(updated)
  assert.equal(updated.items[0]!.id, active.id)
  assert.deepEqual(frames.at(-1), [notice.title])
  store.save({ revision: updated.revision, items: [{ ...active, enabled: false }] })
  assert.deepEqual(frames.at(-1), [])
  const restarted = new NoticeStore(root, items => frames.push(items.map(item => item.title)))
  context.after(() => restarted.stop())
  restarted.start(assert.fail)
  assert.equal(restarted.list().items[0]?.enabled, false)
  assert.equal(restarted.list().items[0]?.id, active.id)
  assert.deepEqual(frames.at(-1), [])
})

test('a failed write leaves the loaded notices unchanged and does not broadcast', (context) => {
  const root = mkdtempSync(join(tmpdir(), 'iaxweb-notices-'))
  context.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'data/notices.json')
  mkdirSync(join(root, 'data'))
  writeFileSync(file, JSON.stringify([notice]))
  let broadcasts = 0
  const store = new NoticeStore(root, () => broadcasts++)
  context.after(() => store.stop())
  store.start(assert.fail)
  const initial = store.list()
  assert.equal(initial.items.length, 1)
  rmSync(file)
  mkdirSync(file)
  assert.throws(() => store.save({ revision: initial.revision, items: [] }))
  assert.equal(store.list(), initial)
  assert.equal(broadcasts, 1)
})
