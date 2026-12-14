import assert from 'node:assert/strict'
import test from 'node:test'
import { noticeSchema } from '@iaxweb/contracts'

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
