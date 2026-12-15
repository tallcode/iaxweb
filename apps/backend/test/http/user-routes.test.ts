import type { TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import fastifyCookie from '@fastify/cookie'
import Fastify from 'fastify'
import { AdminAuth, hashPassword } from '../../src/admin/auth.js'
import { LoginRateLimiter } from '../../src/admin/login-rate-limiter.js'
import { registerAdminRoutes } from '../../src/http/admin-routes.js'
import { RecordRepository } from '../../src/records/record-repository.js'

async function setupUserRoutes(t: TestContext, existingNames: string[] = []) {
  const directory = mkdtempSync(join(tmpdir(), 'iaxweb-user-routes-'))
  t.after(() => rmSync(directory, { force: true, recursive: true }))
  const file = join(directory, 'admin.json')
  const passwordHash = hashPassword('secret')
  const config = JSON.stringify({ users: [{ username: 'system', passwordHash }] })
  writeFileSync(file, config)
  if (existingNames.length)
    writeFileSync(join(directory, 'users.json'), JSON.stringify({ users: existingNames.map(username => ({ username, passwordHash, role: 'viewer' })) }))
  const auth = new AdminAuth(file, join(directory, 'sessions.json'))
  const app = Fastify()
  const repository = new RecordRepository(':memory:')
  t.after(() => repository.close())
  t.after(() => app.close())
  await app.register(fastifyCookie)
  await app.register(registerAdminRoutes, {
    prefix: '/api/admin',
    adminAuth: auth,
    loginRateLimiter: new LoginRateLimiter(),
    recordingsDirectory: directory,
    recordRepository: repository,
    sessionMaxAgeSeconds: AdminAuth.sessionMaxAgeSeconds,
    spotRelay: { publishReview() {} },
  })
  return { app, auth, config, file }
}

test('all administrators can manage users without exposing or editing system accounts', async (t) => {
  const { app, auth, config, file } = await setupUserRoutes(t)
  for (const role of ['admin', 'editor', 'viewer'] as const)
    await auth.createUser(role, 'secret', role)
  assert.equal((await app.inject({ url: '/api/admin/users' })).statusCode, 401)
  for (const username of ['system', 'admin', 'editor', 'viewer']) {
    const token = await auth.login(username, 'secret')
    const headers = { cookie: `admin_token=${token}` }
    const allowed = username === 'system' || username === 'admin'
    const list = await app.inject({ headers, url: '/api/admin/users' })
    assert.equal(list.statusCode, allowed ? 200 : 403)
    if (allowed) {
      assert.equal(Object.hasOwn(list.json(), 'user'), false)
      assert.equal(list.json().items.some((user: { username: string }) => user.username === 'system'), false)
      assert.equal(list.body.includes('passwordHash'), false)
      assert.equal(list.body.includes('scrypt$'), false)
    }
    const created = await app.inject({ headers, method: 'POST', payload: { username: `new-${username}`, password: 'initial', role: 'viewer' }, url: '/api/admin/users' })
    assert.equal(created.statusCode, allowed ? 201 : 403)
    const update = await app.inject({ headers, method: 'PATCH', payload: { role: 'editor' }, url: '/api/admin/users/new-system' })
    assert.equal(update.statusCode, allowed ? 200 : 403)
    const remove = await app.inject({ headers, method: 'DELETE', url: '/api/admin/users/missing' })
    assert.equal(remove.statusCode, allowed ? 404 : 403)
  }
  const token = await auth.login('system', 'secret')
  const headers = { cookie: `admin_token=${token}` }
  const details = await app.inject({ headers, url: '/api/admin/users/new-system' })
  assert.deepEqual(details.json(), { username: 'new-system', role: 'editor' })
  assert.equal((await app.inject({ headers, url: '/api/admin/users/system' })).statusCode, 404)
  assert.equal((await app.inject({ headers, method: 'DELETE', url: '/api/admin/users/system' })).statusCode, 404)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { role: 'viewer' }, url: '/api/admin/users/system' })).statusCode, 404)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { username: 'system' }, url: '/api/admin/users/new-system' })).statusCode, 409)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: 'system', password: 'secret' }, url: '/api/admin/users' })).statusCode, 409)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: 'bad', password: '' }, url: '/api/admin/users' })).statusCode, 400)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: 'bad', password: 'secret', role: 'system' }, url: '/api/admin/users' })).statusCode, 400)
  const longestName = 'u'.repeat(18)
  const longestPassword = 'p'.repeat(32)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: longestName, password: longestPassword }, url: '/api/admin/users' })).statusCode, 201)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: `${longestName}x`, password: 'secret' }, url: '/api/admin/users' })).statusCode, 400)
  assert.equal((await app.inject({ headers, method: 'POST', payload: { username: 'too-long-password', password: `${longestPassword}x` }, url: '/api/admin/users' })).statusCode, 400)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { username: `${longestName}x` }, url: `/api/admin/users/${longestName}` })).statusCode, 400)
  assert.equal((await app.inject({ headers, method: 'PATCH', payload: { password: `${longestPassword}x` }, url: `/api/admin/users/${longestName}` })).statusCode, 400)
  assert.ok(await auth.login(longestName, longestPassword))
  assert.equal((await app.inject({ headers, method: 'DELETE', url: '/api/admin/users/new-system' })).statusCode, 204)
  assert.equal(auth.findUser('new-system'), undefined)
  assert.equal(readFileSync(file, 'utf8'), config)
})

test('rejects new dot segment usernames while existing accounts can still be managed', async (t) => {
  const { app, auth } = await setupUserRoutes(t, ['.', '..', '@.', '@..', 'a.b'])
  const headers = { cookie: `admin_token=${await auth.login('system', 'secret')}` }
  for (const username of ['.', '..']) {
    const url = `/api/admin/users/by-name/@${username}`
    const viewer = { cookie: `admin_token=${await auth.login(username, 'secret')}` }
    assert.equal((await app.inject({ method: 'DELETE', url })).statusCode, 401)
    assert.equal((await app.inject({ headers: viewer, method: 'DELETE', url })).statusCode, 403)
    assert.deepEqual((await app.inject({ headers, url })).json(), { username, role: 'viewer' })

    const invalid = { username: ` ${username} ` }
    assert.equal((await app.inject({ headers, method: 'POST', payload: { ...invalid, password: 'secret' }, url: '/api/admin/users' })).statusCode, 400)
    assert.equal((await app.inject({ headers, method: 'PATCH', payload: invalid, url: '/api/admin/users/a.b' })).statusCode, 400)
    await assert.rejects(auth.createUser(username, 'secret', 'viewer'), { statusCode: 400 })
    await assert.rejects(auth.updateUser('a.b', { username }), { statusCode: 400 })

    const edited = await app.inject({ headers, method: 'PATCH', payload: { role: 'editor' }, url })
    assert.deepEqual(edited.json(), { username, role: 'editor' })
    assert.deepEqual(auth.findUser(`@${username}`), { username: `@${username}`, role: 'viewer' })
  }
  const renamed = await app.inject({ headers, method: 'PATCH', payload: { username: 'new.name' }, url: '/api/admin/users/by-name/@.' })
  assert.deepEqual(renamed.json(), { username: 'new.name', role: 'editor' })
  assert.equal(auth.findUser('.'), undefined)
  const url = '/api/admin/users/by-name/@..'
  assert.equal((await app.inject({ headers, method: 'DELETE', url })).statusCode, 204)
  assert.equal(auth.findUser('..'), undefined)
  assert.equal((await app.inject({ headers, method: 'DELETE', url })).statusCode, 404)
  assert.ok(auth.findUser('@..'))
})
