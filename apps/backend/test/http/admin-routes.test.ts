import type { AdminRecordPage } from '@iaxweb/contracts'
import type { RecognitionRecord } from '../../src/records/types.js'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import fastifyCookie from '@fastify/cookie'
import Fastify from 'fastify'
import { AdminAuth, hashPassword } from '../../src/admin/auth.js'
import { LoginRateLimiter } from '../../src/admin/login-rate-limiter.js'
import { AudioRuntime } from '../../src/gateway/audio-runtime.js'
import { registerAdminRoutes } from '../../src/http/admin-routes.js'
import { RecordRepository } from '../../src/records/record-repository.js'
import { RecordingStore } from '../../src/records/recording-store.js'

test('admin routes use hardened Fastify cookies and tolerate malformed cookies', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-fastify-admin-'))
  context.after(() => rmSync(directory, { force: true, recursive: true }))
  const usersFile = join(directory, 'admin.json')
  const sessionsFile = join(directory, 'sessions.json')
  writeFileSync(usersFile, JSON.stringify({
    users: [{ passwordHash: hashPassword('secret'), role: 'admin', username: 'admin' }],
  }))
  mkdirSync(join(directory, '20260814'))

  const repository = new RecordRepository(':memory:')
  context.after(() => repository.close())
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCookie)
  await app.register(registerAdminRoutes, {
    adminAuth: new AdminAuth(usersFile, sessionsFile),
    loginRateLimiter: new LoginRateLimiter(),
    nodeDefinitions: { 1901: { NAME: 'BR5AI', TYPE: 'REPEATER' } },
    prefix: '/api/admin',
    recordingsDirectory: directory,
    recordRepository: repository,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
    spotRelay: { publishReview() {} },
  })

  for (let attempt = 0; attempt < 11; attempt++) {
    const response = await app.inject({ method: 'POST', url: '/api/admin/login', payload: { username: `missing-${attempt}`, password: 'bad' } })
    assert.equal(response.statusCode, 401, 'different usernames must not share an IP limit')
  }
  for (let attempt = 0; attempt < 11; attempt++) {
    const response = await app.inject({ method: 'POST', url: '/api/admin/login', payload: { username: 'same-account', password: 'bad' } })
    assert.equal(response.statusCode, attempt < 10 ? 401 : 429)
  }

  const login = await app.inject({
    headers: { 'x-forwarded-proto': 'https' },
    method: 'POST',
    payload: { password: 'secret', username: 'admin' },
    url: '/api/admin/login',
  })
  assert.equal(login.statusCode, 204)
  const setCookie = login.headers['set-cookie']
  const cookie = Array.isArray(setCookie) ? setCookie[0] : setCookie
  assert.match(cookie ?? '', /^admin_token=/)
  assert.match(cookie ?? '', /HttpOnly/)
  assert.match(cookie ?? '', /SameSite=Strict/)
  assert.match(cookie ?? '', /Secure/)

  const authenticated = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records',
  })
  assert.equal(authenticated.statusCode, 200)
  assert.deepEqual(authenticated.json(), { items: [], page: 1, pageSize: 50, total: 0 })
  assert.match(String(authenticated.headers['server-timing']), /^db;dur=\d+\.\d{2}, recordings;dur=\d+\.\d{2}$/)

  const session = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/session',
  })
  assert.equal(session.statusCode, 200)
  assert.deepEqual(session.json(), { role: 'admin', username: 'admin', system: true })

  const segment: RecognitionRecord = {
    callsign: 'BG5AAA',
    durationMs: 1_000,
    id: 'matching-segment',
    recognition: '这里是 BG5AAA',
    sourceRepeaterId: '1901',
    timestamp: '2026-08-14T12:00:00.000Z',
    voicedMs: 900,
  }
  repository.insert('1900', segment)
  repository.updateAutomaticCallsign(segment)
  const exactSearch = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records?callsign=bg5aaa',
  })
  assert.equal(exactSearch.statusCode, 200)
  const listed = exactSearch.json<AdminRecordPage>().items[0]
  assert.ok(listed)
  assert.equal(listed.hasAudio, false)
  assert.equal(listed.nodeId, '1900')
  assert.equal(listed.sourceRepeaterId, '1901')
  assert.equal(listed.sourceRepeaterName, 'BR5AI')
  assert.equal(Object.hasOwn(exactSearch.json(), 'recordingDates'), false)
  assert.equal(Object.hasOwn(exactSearch.json(), 'user'), false)
  assert.equal(exactSearch.json().total, 1)
  const editedOnlySearch = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records?callsign=bg5aaa&editedOnly=true',
  })
  assert.equal(editedOnlySearch.statusCode, 200)
  assert.equal(editedOnlySearch.json().total, 0)
  const reviewedOnlySearch = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records?reviewedOnly=true',
  })
  assert.equal(reviewedOnlySearch.statusCode, 200)
  assert.equal(reviewedOnlySearch.json().total, 0)
  repository.updateManualReview(segment.id, { callsign: 'BG5AAA' })
  const reviewedSearch = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records?callsign=bg5aaa&editedOnly=true',
  })
  assert.equal(reviewedSearch.json().total, 1)
  const calleeUpdate = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    method: 'PATCH',
    payload: { callsign: 'bg5bbb' },
    url: '/api/admin/records/matching-segment/manual-callee-callsign',
  })
  assert.equal(calleeUpdate.statusCode, 200)
  assert.equal(calleeUpdate.json().calleeCallsign, 'BG5BBB')
  const headers = { cookie: cookie!.split(';', 1)[0] }
  const manualText = await app.inject({ headers, method: 'PATCH', payload: { recognition: ' 人工确认文本 ' }, url: '/api/admin/records/matching-segment/manual-recognition' })
  assert.equal(manualText.statusCode, 200)
  assert.equal(manualText.json().manualRecognition, '人工确认文本')
  assert.equal(manualText.json().recognition, segment.recognition)
  assert.equal(manualText.json().reviewed, false)
  for (const reviewed of [true, false]) {
    const review = await app.inject({ headers, method: 'PATCH', payload: { reviewed }, url: '/api/admin/records/matching-segment/manual-review' })
    assert.equal(review.statusCode, 200)
    assert.equal(review.json().reviewed, reviewed)
    assert.equal(review.json().manualRecognition, '人工确认文本')
    const filtered = await app.inject({ headers, url: '/api/admin/records?editedOnly=true&reviewedOnly=true' })
    assert.equal(filtered.statusCode, 200)
    assert.equal(filtered.json().total, reviewed ? 1 : 0)
  }
  for (const payload of [{}, { reviewed: 'false' }, { reviewed: null }, { reviewed: 1 }]) {
    const invalid = await app.inject({ headers, method: 'PATCH', payload, url: '/api/admin/records/matching-segment/manual-review' })
    assert.equal(invalid.statusCode, 400)
  }
  const clearText = await app.inject({ headers, method: 'PATCH', payload: { recognition: '' }, url: '/api/admin/records/matching-segment/manual-recognition' })
  assert.equal(clearText.json().manualRecognition, null)
  const unauthenticated = await app.inject({ method: 'PATCH', payload: { reviewed: true }, url: '/api/admin/records/matching-segment/manual-review' })
  assert.equal(unauthenticated.statusCode, 401)
  const missing = await app.inject({ headers, method: 'PATCH', payload: { reviewed: true }, url: '/api/admin/records/missing/manual-review' })
  assert.equal(missing.statusCode, 404)
  const emptyCaller = { ...segment, id: 'empty-caller', sourceRepeaterId: '1902' }
  repository.insert('1900', emptyCaller)
  const callerUrl = '/api/admin/records/empty-caller/manual-callsign'
  const reviewUrl = '/api/admin/records/empty-caller/manual-review'
  const mark = () => app.inject({ headers, method: 'PATCH', payload: { reviewed: true }, url: reviewUrl })
  assert.equal((await mark()).statusCode, 400)
  assert.equal(repository.find(emptyCaller.id)?.reviewed, false)
  await app.inject({ headers, method: 'PATCH', payload: { callsign: 'BG5BBB' }, url: '/api/admin/records/empty-caller/manual-callee-callsign' })
  assert.equal((await mark()).statusCode, 400, 'callee cannot substitute for caller')
  await app.inject({ headers, method: 'PATCH', payload: { callsign: 'BG5CCC' }, url: callerUrl })
  assert.equal((await mark()).statusCode, 200)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { callsign: null }, url: callerUrl })).statusCode, 400)
  assert.equal(repository.find(emptyCaller.id)?.manualCallsign, 'BG5CCC')
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { reviewed: false }, url: reviewUrl })).statusCode, 200)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { callsign: null }, url: callerUrl })).statusCode, 200)
  repository.updateAutomaticCallsign(emptyCaller)
  const aiOnlyReview = await mark()
  assert.equal(aiOnlyReview.statusCode, 200)
  assert.equal(aiOnlyReview.json().manualCallsign, null)
  assert.equal(aiOnlyReview.json().effectiveCallsign, segment.callsign)
  const partialSearch = await app.inject({
    headers: { cookie: cookie!.split(';', 1)[0] },
    url: '/api/admin/records?callsign=BG5AA',
  })
  assert.equal(partialSearch.statusCode, 200)
  assert.equal(partialSearch.json().total, 0)

  await context.test('filters the effective caller by a suffix without wildcard syntax', async () => {
    repository.updateManualReview(segment.id, { callsign: 'BA3XAA' })
    const search = (callsign: string, page = 1) => {
      const query = new URLSearchParams({ callsign, page: String(page), pageSize: '1' })
      return app.inject({ headers, url: `/api/admin/records?${query}` })
    }

    const first = await search('aa')
    const second = await search('aa', 2)
    assert.equal(first.statusCode, 200)
    assert.equal(second.statusCode, 200)
    const firstPage = first.json<AdminRecordPage>()
    const secondPage = second.json<AdminRecordPage>()
    assert.deepEqual([firstPage.total, secondPage.total], [2, 2])
    assert.deepEqual(firstPage.items.map(item => [item.id, item.callsign, item.effectiveCallsign]), [[segment.id, 'BG5AAA', 'BA3XAA']])
    assert.deepEqual(secondPage.items.map(item => [item.id, item.effectiveCallsign]), [[emptyCaller.id, 'BG5AAA']])
    assert.equal(secondPage.items[0]?.sourceRepeaterId, '1902')
    assert.equal(secondPage.items[0]?.sourceRepeaterName, null)

    const fullCallsign = await search('ba3xaa')
    assert.equal(fullCallsign.statusCode, 200)
    assert.equal(fullCallsign.json<AdminRecordPage>().total, 1)
    assert.equal(fullCallsign.json<AdminRecordPage>().items[0]?.id, segment.id)
    const original = await search('aaa')
    assert.equal(original.statusCode, 200)
    assert.equal(original.json<AdminRecordPage>().total, 1)
    assert.equal(original.json<AdminRecordPage>().items[0]?.id, emptyCaller.id)
    for (const callsign of ['5a', 'bbb']) {
      const response = await search(callsign)
      assert.equal(response.statusCode, 200)
      assert.equal(response.json<AdminRecordPage>().total, 0)
    }
    for (const callsign of ['A', '%AA', 'A%', '%%AA', '%AA%', '_', 'A_', 'éa']) {
      assert.equal((await search(callsign)).statusCode, 400, callsign)
    }
  })

  const malformed = await app.inject({
    headers: { cookie: 'broken=%; admin_token=invalid' },
    url: '/api/admin/records',
  })
  assert.equal(malformed.statusCode, 401)

  const deletable = { ...segment, id: 'a1b2c3d4-e5f6-7890-abcd-ef0123456789' }
  repository.insert('1900', deletable)
  const recordings = new RecordingStore(directory)
  const wav = recordings.save(deletable.id, deletable.timestamp, new Uint8Array([82, 73, 70, 70]))
  const deleteUrl = `/api/admin/records/${deletable.id}`
  assert.equal((await app.inject({ method: 'DELETE', url: deleteUrl })).statusCode, 401)
  assert.ok(repository.find(deletable.id))
  assert.equal(existsSync(wav), true)
  const deleted = await app.inject({ headers, method: 'DELETE', url: deleteUrl })
  assert.equal(deleted.statusCode, 204)
  assert.equal(repository.find(deletable.id), undefined)
  assert.equal(existsSync(wav), false)
  assert.ok(repository.find(segment.id))
  assert.equal((await app.inject({ headers, method: 'DELETE', url: deleteUrl })).statusCode, 404)

  repository.insert('1900', deletable)
  assert.equal((await app.inject({ headers, url: `${deleteUrl}/audio` })).statusCode, 404)
  mkdirSync(wav)
  const unreadable = await app.inject({ headers, url: `${deleteUrl}/audio` })
  assert.equal(unreadable.statusCode, 500)
  assert.deepEqual(unreadable.json(), { message: '记录操作失败，请稍后重试' })
  assert.equal((await app.inject({ headers, method: 'DELETE', url: deleteUrl })).statusCode, 500)
  assert.ok(repository.find(deletable.id))
  assert.equal(existsSync(wav), true)
  rmSync(wav, { recursive: true })
  assert.equal((await app.inject({ headers, method: 'DELETE', url: deleteUrl })).statusCode, 204)
  assert.equal(repository.find(deletable.id), undefined)
})

test('authenticated readers can locate an unfiltered record page by ID', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-record-location-'))
  context.after(() => rmSync(directory, { recursive: true, force: true }))
  const usersFile = join(directory, 'admin.json')
  writeFileSync(usersFile, JSON.stringify({ users: [{ username: 'admin', passwordHash: hashPassword('secret'), role: 'admin' }] }))
  const auth = new AdminAuth(usersFile, join(directory, 'sessions.json'))
  await auth.createUser('reader', 'secret', 'viewer')
  const token = await auth.login('reader', 'secret')
  const headers = { cookie: `admin_token=${token}` }
  const repository = new RecordRepository(':memory:')
  context.after(() => repository.close())
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCookie)
  await app.register(registerAdminRoutes, {
    adminAuth: auth,
    loginRateLimiter: new LoginRateLimiter(),
    prefix: '/api/admin',
    recordingsDirectory: directory,
    recordRepository: repository,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
  })
  for (const [id, timestamp] of [
    ['latest', '2026-08-12T12:00:00.000Z'],
    ['same-z', '2026-08-11T12:00:00.000Z'],
    ['same-m', '2026-08-11T12:00:00.000Z'],
    ['same-a', '2026-08-11T12:00:00.000Z'],
    ['oldest', '2026-08-10T12:00:00.000Z'],
  ] as const) {
    repository.insert('1900', { id, timestamp, recognition: '示例消息', durationMs: 1000, voicedMs: 900 })
  }
  repository.updateManualReview('same-m', { callsign: 'BG5AAA' })

  const response = await app.inject({
    headers,
    url: '/api/admin/records?recordId=same-m&pageSize=2&page=999&callsign=ZZ&editedOnly=true&reviewedOnly=true',
  })
  assert.equal(response.statusCode, 200)
  const located = response.json<AdminRecordPage>()
  assert.equal(located.page, 2)
  assert.equal(located.pageSize, 2)
  assert.equal(located.total, 5)
  assert.deepEqual(located.items.map(item => item.id), ['same-m', 'same-a'])
  assert.ok(located.items.every(item => item.hasAudio === false))
  assert.equal(response.headers['cache-control'], 'no-store')
  const boundary = await app.inject({ headers, url: '/api/admin/records?recordId=same-z&pageSize=2' })
  assert.equal(boundary.json<AdminRecordPage>().page, 1)
  const last = await app.inject({ headers, url: '/api/admin/records?recordId=oldest&pageSize=2' })
  assert.equal(last.json<AdminRecordPage>().page, 3)
  assert.deepEqual(last.json<AdminRecordPage>().items.map(item => item.id), ['oldest'])
  assert.equal((await app.inject({ headers, url: '/api/admin/records?recordId=missing' })).statusCode, 404)
  for (const query of ['recordId=', 'recordId=%20', `recordId=${'a'.repeat(129)}`, 'recordId=same-m&recordId=same-z', 'recordId=same-m&pageSize=0', 'recordId=same-m&pageSize=101', 'recordId=same-m&pageSize=2.5']) {
    assert.equal((await app.inject({ headers, url: `/api/admin/records?${query}` })).statusCode, 400, query)
  }
  assert.equal((await app.inject({ url: '/api/admin/records?recordId=same-m' })).statusCode, 401)

  await context.test('distinguishes invalid pagination from storage failures', async (t) => {
    const fail = () => {
      throw new Error('Private database details')
    }
    const list = t.mock.method(repository, 'list', fail)
    const locate = t.mock.method(repository, 'listContaining', fail)
    for (const query of ['page=0', 'page=-1', 'page=1.5', 'page=1&page=2', 'page=9007199254740991', 'pageSize=', 'pageSize=101', 'recordId=missing&pageSize=0']) {
      const response = await app.inject({ headers, url: `/api/admin/records?${query}` })
      assert.equal(response.statusCode, 400, query)
      assert.equal(response.body, 'Invalid pagination')
    }
    assert.equal(list.mock.callCount(), 0)
    assert.equal(locate.mock.callCount(), 0)
    for (const query of ['page=1', 'recordId=same-m']) {
      const response = await app.inject({ headers, url: `/api/admin/records?${query}` })
      assert.equal(response.statusCode, 500)
      assert.deepEqual(response.json(), { message: '记录操作失败，请稍后重试' })
    }
  })
})

test('admin routes report disabled persistence without parsing a request body', async (context) => {
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCookie)
  await app.register(registerAdminRoutes, {
    adminAuth: undefined,
    loginRateLimiter: new LoginRateLimiter(),
    recordingsDirectory: '.',
    recordRepository: undefined,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
    spotRelay: { publishReview() {} },
  })

  const response = await app.inject({ method: 'POST', url: '/login' })
  assert.equal(response.statusCode, 503)
  assert.equal(response.body, 'Persistence is disabled')
})

test('only administrators can change audio features or disconnect HUB listeners', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-admin-audio-'))
  context.after(() => rmSync(directory, { force: true, recursive: true }))
  const usersFile = join(directory, 'admin.json')
  writeFileSync(usersFile, JSON.stringify({ users: [{ username: 'admin', passwordHash: hashPassword('secret') }] }))
  const auth = new AdminAuth(usersFile, join(directory, 'sessions.json'))
  await auth.createUser('editor', 'secret', 'editor')
  await auth.createUser('viewer', 'secret', 'viewer')

  const nodeDefinitions = {
    1900: { NAME: '测试 HUB', TYPE: 'HUB', AI: true, AUDIO: false },
    1901: { NAME: '测试中继', TYPE: 'REPEATER', AI: true, AUDIO: true },
  } as const
  const audioRuntime = new AudioRuntime({
    aiService: undefined,
    config: { servers: ['nats://127.0.0.1:4222'], subjectRoot: 'fixture.audio' },
    currentSnapshot: () => undefined,
    nodeDefinitions,
    spotPublishingEnabled: false,
  })
  const repository = new RecordRepository(':memory:')
  context.after(() => repository.close())
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCookie)
  const options = {
    adminAuth: auth,
    audioRuntime,
    loginRateLimiter: new LoginRateLimiter(),
    recordingsDirectory: directory,
    recordRepository: repository,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
  }
  const audioCaptcha = { enabled: true }
  await app.register(registerAdminRoutes, { ...options, prefix: '/api/admin', audioCaptcha })
  await app.register(registerAdminRoutes, { ...options, prefix: '/unconfigured' })

  const url = '/api/admin/audio'
  const nodeUrl = `${url}/1900`
  const setCaptcha = { method: 'PATCH', url: `${url}/captcha`, payload: { enabled: false } } as const
  const disconnect = { method: 'POST', url: `${nodeUrl}/disconnect` } as const
  const disconnectClient = { method: 'POST', url: `${nodeUrl}/clients/3a4f0152-b36f-499d-a19d-bc98b0fc59a7/disconnect` } as const
  const pause = { aiEnabled: false }
  assert.equal((await app.inject(setCaptcha)).statusCode, 401)
  assert.equal((await app.inject(disconnectClient)).statusCode, 401)
  assert.equal((await app.inject(disconnect)).statusCode, 401)
  assert.equal((await app.inject({ url })).statusCode, 401)
  assert.equal((await app.inject({ method: 'PATCH', payload: pause, url: nodeUrl })).statusCode, 401)
  for (const username of ['editor', 'viewer']) {
    const token = await auth.login(username, 'secret')
    assert.ok(token)
    const headers = { cookie: `admin_token=${token}` }
    assert.equal((await app.inject({ headers, url })).statusCode, 403)
    assert.equal((await app.inject({ headers, ...setCaptcha })).statusCode, 403)
    assert.equal((await app.inject({ headers, method: 'PATCH', payload: pause, url: nodeUrl })).statusCode, 403)
    assert.equal((await app.inject({ headers, ...disconnect })).statusCode, 403)
    assert.equal((await app.inject({ headers, ...disconnectClient })).statusCode, 403)
  }

  const token = await auth.login('admin', 'secret')
  assert.ok(token)
  const headers = { cookie: `admin_token=${token}` }
  const original = {
    id: '1900',
    name: '测试 HUB',
    audioConfigured: false,
    aiConfigured: true,
    audioEnabled: false,
    aiEnabled: true,
    connected: false,
  }
  const initial = await app.inject({ headers, url })
  assert.equal(initial.statusCode, 200)
  assert.equal(initial.headers['cache-control'], 'no-store')
  const page = { items: [original], clients: [], captcha: { configured: true, enabled: true } }
  assert.deepEqual(initial.json(), page)
  for (const payload of [{}, { enabled: 'false' }, { enabled: false, configured: true }])
    assert.equal((await app.inject({ headers, ...setCaptcha, payload })).statusCode, 400)
  assert.equal(audioCaptcha.enabled, true)
  const disconnectAll = context.mock.method(audioRuntime.streams, 'disconnectAllAudio')
  for (const [enabled, expectedDisconnects] of [[true, 0], [false, 0], [false, 0], [true, 1], [true, 1]] as const) {
    const response = await app.inject({ headers, ...setCaptcha, payload: { enabled } })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json(), { ...page, captcha: { configured: true, enabled } })
    assert.equal(audioCaptcha.enabled, enabled)
    assert.equal(disconnectAll.mock.callCount(), expectedDisconnects)
    assert.deepEqual((await app.inject({ headers, url })).json(), response.json())
  }
  const lockedCaptcha = await app.inject({ headers, ...setCaptcha, url: '/unconfigured/audio/captcha', payload: { enabled: true } })
  assert.equal(lockedCaptcha.statusCode, 409)
  assert.deepEqual((await app.inject({ headers, url: '/unconfigured/audio' })).json().captcha, { configured: false, enabled: false })
  const stale = await app.inject({ headers, ...disconnectClient })
  assert.equal(stale.statusCode, 200)
  assert.deepEqual(stale.json(), { disconnected: 0 })
  const result = await app.inject({ headers, ...disconnect })
  assert.equal(result.statusCode, 200)
  assert.deepEqual(result.json(), { disconnected: 0 })
  assert.deepEqual((await app.inject({ headers, url })).json(), page)
  for (const payload of [{}, { aiEnabled: 'false' }, { audioEnabled: 1 }, { aiEnabled: false, audioConfigured: true }])
    assert.equal((await app.inject({ headers, method: 'PATCH', payload, url: nodeUrl })).statusCode, 400)
  const locked = await app.inject({ headers, method: 'PATCH', payload: { aiEnabled: false, audioEnabled: true }, url: nodeUrl })
  assert.equal(locked.statusCode, 409)
  assert.deepEqual((await app.inject({ headers, url })).json(), page)
  for (const id of ['1901', '9999']) {
    assert.equal((await app.inject({ headers, method: 'PATCH', payload: pause, url: `${url}/${id}` })).statusCode, 404)
    assert.equal((await app.inject({ headers, method: 'POST', url: `${url}/${id}/disconnect` })).statusCode, 404)
  }

  const paused = await app.inject({ headers, method: 'PATCH', payload: pause, url: nodeUrl })
  assert.equal(paused.statusCode, 200)
  assert.deepEqual(paused.json(), { ...original, aiEnabled: false })
  const restored = await app.inject({ headers, method: 'PATCH', payload: { aiEnabled: true }, url: nodeUrl })
  assert.equal(restored.statusCode, 200)
  assert.deepEqual(restored.json(), original)
})

test('editors can edit fields but only administrators can annotate or delete', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-admin-permissions-'))
  context.after(() => rmSync(directory, { force: true, recursive: true }))
  const passwordHash = hashPassword('secret')
  const usersFile = join(directory, 'admin.json')
  writeFileSync(usersFile, JSON.stringify({ users: [{ username: 'admin', passwordHash }] }))
  writeFileSync(join(directory, 'users.json'), JSON.stringify({ users: [
    { username: 'editor', passwordHash, role: 'editor' },
    { username: 'viewer', passwordHash, role: 'viewer' },
    { username: 'legacy', passwordHash },
    { username: 'empty-role', passwordHash, role: '' },
  ] }))
  const auth = new AdminAuth(usersFile, join(directory, 'sessions.json'))
  const repository = new RecordRepository(':memory:')
  context.after(() => repository.close())
  const segment: RecognitionRecord = {
    id: 'a1b2c3d4-e5f6-7890-abcd-ef0123456789',
    callsign: 'BG5AAA',
    durationMs: 1000,
    voicedMs: 900,
    recognition: '这里是 BG5AAA',
    timestamp: '2026-11-16T00:30:00.000Z',
  }
  repository.insert('1900', segment)
  repository.updateAutomaticCallsign(segment)
  const wav = new RecordingStore(directory).save(segment.id, segment.timestamp, new Uint8Array([82, 73, 70, 70]))
  const app = Fastify()
  context.after(() => app.close())
  await app.register(fastifyCookie)
  await app.register(registerAdminRoutes, {
    prefix: '/api/admin',
    adminAuth: auth,
    loginRateLimiter: new LoginRateLimiter(),
    recordRepository: repository,
    recordingsDirectory: directory,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
    spotRelay: { publishReview() {} },
  })
  for (const username of ['editor', 'viewer', 'legacy', 'empty-role']) {
    const token = await auth.login(username, 'secret')
    assert.ok(token)
    const headers = { cookie: `admin_token=${token}` }
    const role = username === 'editor' ? 'editor' : 'viewer'
    const session = await app.inject({ headers, url: '/api/admin/session' })
    assert.deepEqual(session.json(), { username, role })
    const page = await app.inject({ headers, url: '/api/admin/records' })
    assert.equal(page.statusCode, 200)
    assert.equal(Object.hasOwn(page.json(), 'user'), false)
    assert.equal(Object.hasOwn(page.json(), 'recordingDates'), false)
    assert.equal((await app.inject({ headers, url: `/api/admin/records/${segment.id}/audio` })).statusCode, 200)
    for (const [endpoint, payload] of [
      ['manual-recognition', { recognition: '人工文本' }],
      ['manual-callsign', { callsign: 'BG5BBB' }],
      ['manual-callee-callsign', { callsign: 'BG5CCC' }],
    ] as const) {
      const response = await app.inject({ headers, method: 'PATCH', payload, url: `/api/admin/records/${segment.id}/${endpoint}` })
      assert.equal(response.statusCode, role === 'editor' ? 200 : 403)
    }
    const review = await app.inject({ headers, method: 'PATCH', payload: { reviewed: true }, url: `/api/admin/records/${segment.id}/manual-review` })
    assert.equal(review.statusCode, 403)
    assert.equal((await app.inject({ headers, method: 'DELETE', url: `/api/admin/records/${segment.id}` })).statusCode, 403)
    assert.equal(repository.find(segment.id)?.reviewed, false)
    assert.equal(existsSync(wav), true)
  }
  const administrator = { cookie: `admin_token=${await auth.login('admin', 'secret')}` }
  const editor = { cookie: `admin_token=${await auth.login('editor', 'secret')}` }
  const reviewUrl = `/api/admin/records/${segment.id}/manual-review`
  assert.equal((await app.inject({ headers: administrator, method: 'PATCH', payload: { reviewed: true }, url: reviewUrl })).statusCode, 200)
  const locked = repository.find(segment.id)
  const edits = [
    ['manual-recognition', { recognition: '已标注后尝试编辑' }],
    ['manual-callsign', { callsign: 'BG5DDD' }],
    ['manual-callee-callsign', { callsign: 'BG5EEE' }],
  ] as const
  for (const [endpoint, payload] of edits) {
    const response = await app.inject({ headers: editor, method: 'PATCH', payload, url: `/api/admin/records/${segment.id}/${endpoint}` })
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().message, '记录已标注，只有管理员可以编辑')
  }
  assert.deepEqual(repository.find(segment.id), locked)
  for (const [endpoint, payload] of edits)
    assert.equal((await app.inject({ headers: administrator, method: 'PATCH', payload, url: `/api/admin/records/${segment.id}/${endpoint}` })).statusCode, 200)
  assert.equal(repository.find(segment.id)?.reviewed, true)
  assert.equal((await app.inject({ headers: administrator, method: 'PATCH', payload: { reviewed: false }, url: reviewUrl })).statusCode, 200)
  for (const [endpoint, payload] of edits)
    assert.equal((await app.inject({ headers: editor, method: 'PATCH', payload, url: `/api/admin/records/${segment.id}/${endpoint}` })).statusCode, 200)
})
