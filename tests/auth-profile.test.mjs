import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'

// Node strips TypeScript; resolve the extensionless imports used by Next.js.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL)
      if (existsSync(candidate)) return nextResolve(candidate.href, context)
    }
    return nextResolve(specifier, context)
  },
})
const { authService } = await import('../lib/auth.ts')
const profile = { id: 42, email: 'member@example.test', first_name: 'Test', last_name: 'Member' }
let requests
let pending
let storage
let originalFetch
let originalStorage
let originalDocument

beforeEach(() => {
  requests = []
  pending = []
  storage = new Map([['session_uid', '42']])
  originalFetch = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { cookie: 'session=1' } })
  globalThis.fetch = async (url, options) => {
    requests.push({ url, ...options })
    assert.ok(pending.length, `Unexpected request: ${url}`)
    const result = pending.shift()
    if (result instanceof Error) throw result
    return Response.json(result.body, { status: result.status })
  }
})
afterEach(() => {
  for (const [key, descriptor] of [['fetch', originalFetch], ['localStorage', originalStorage], ['document', originalDocument]]) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
})
const reply = (status, body = {}) => ({ status, body })
const paths = () => requests.map(request => new URL(request.url, 'https://example.test').pathname)
function assertLoggedOut() {
  assert.equal(storage.has('session_uid'), false)
  assert.equal(storage.has('access_token'), false)
  assert.equal(storage.has('refresh_token'), false)
  assert.match(document.cookie, /session=;/)
}

test('successful profile request does not refresh', async () => {
  pending.push(reply(200, profile))
  assert.deepEqual(await authService.getProfile(), profile)
  assert.deepEqual(paths(), ['/api/me/'])
  assert.equal(requests[0].credentials, 'include')
  assert.equal(storage.get('session_uid'), '42')
})

test('401 refreshes via the cookie endpoint and retries', async () => {
  pending.push(reply(401), reply(200, { access: 'a2' }), reply(200, profile))
  assert.deepEqual(await authService.getProfile(), profile)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/me/'])
  const refresh = requests.find(request => request.url.endsWith('/auth/refresh/'))
  assert.equal(refresh.credentials, 'include')
  assert.equal(refresh.body, '{}')
  for (const request of requests) {
    assert.equal(new Headers(request.headers).get('Authorization'), null)
  }
})

test('persistent 401 logs out without starting another refresh cycle', async () => {
  pending.push(reply(401), reply(200, { access: 'a2' }), reply(401))
  await assert.rejects(authService.getProfile(), /Authentication required/)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/me/', '/api/auth/logout/'])
  assertLoggedOut()
})

test('failed refresh logs out without retrying the profile', async () => {
  pending.push(reply(401), reply(401))
  await assert.rejects(authService.getProfile(), /Authentication required/)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/auth/logout/'])
  assertLoggedOut()
})

test('missing session marker logs out without calling refresh endpoint', async () => {
  storage.delete('session_uid')
  pending.push(reply(401))
  await assert.rejects(authService.getProfile(), /Authentication required/)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/logout/'])
  assertLoggedOut()
})

test('non-authentication profile failure does not refresh or clear session', async () => {
  pending.push(reply(503))
  await assert.rejects(authService.getProfile(), /Failed to fetch profile/)
  assert.deepEqual(paths(), ['/api/me/'])
  assert.equal(storage.get('session_uid'), '42')
})

test('server failure after refresh preserves the session', async () => {
  pending.push(reply(401), reply(200, { access: 'a2' }), reply(503))
  await assert.rejects(authService.getProfile(), /Failed to fetch profile/)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/me/'])
  assert.equal(storage.get('session_uid'), '42')
})

test('refresh network failure logs out', async () => {
  pending.push(reply(401), new TypeError('Network unavailable'))
  await assert.rejects(authService.getProfile(), /Authentication required/)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/auth/logout/'])
  assertLoggedOut()
})

test('profile retry network failure preserves the session', async () => {
  const networkError = new TypeError('Profile network unavailable')
  pending.push(reply(401), reply(200, { access: 'a2' }), networkError)
  await assert.rejects(authService.getProfile(), error => error === networkError)
  assert.deepEqual(paths(), ['/api/me/', '/api/auth/refresh/', '/api/me/'])
  assert.equal(storage.get('session_uid'), '42')
})
