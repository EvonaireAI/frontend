import assert from 'node:assert/strict'
import { test } from 'node:test'

// authedFetch attaches the cookie session via credentials:"include", drops
// any Authorization header a caller still passes, retries once on 401 after
// a deduplicated cookie refresh, and refuses to replay a request under a
// different account than the one it was sent for. The session_uid marker is
// the only synchronous signal of which account the session belongs to.

const { authedFetch } = await import('../lib/authed-fetch.ts')

const store = new Map()
globalThis.localStorage = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => void store.set(key, String(value)),
  removeItem: (key) => void store.delete(key),
  clear: () => store.clear(),
}
globalThis.window = globalThis

let calls
function stubFetch(handler) {
  calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return handler(String(url), init, calls.length)
  }
}
const jsonResponse = (status, body = {}) => new Response(JSON.stringify(body), { status })
const authOf = (call) => new Headers(call.init.headers).get('Authorization')

function reset() {
  store.clear()
  store.set('session_uid', '7')
  stubFetch(() => jsonResponse(200, { ok: true }))
}

test('requests go out with credentials include and no Authorization header', async () => {
  reset()
  const res = await authedFetch('/api/things/', {
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer stale' },
  })
  assert.equal(res.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.credentials, 'include')
  assert.equal(authOf(calls[0]), null)
  assert.equal(new Headers(calls[0].init.headers).get('Content-Type'), 'application/json')
})

test('a 401 triggers one cookie refresh and a retry', async () => {
  reset()
  let refreshed = false
  stubFetch((url) => {
    if (url.endsWith('/auth/refresh/')) {
      refreshed = true
      return jsonResponse(200, { access: 'a2' })
    }
    return refreshed ? jsonResponse(200, { ok: true }) : jsonResponse(401)
  })

  const res = await authedFetch('/api/things/')
  assert.equal(res.status, 200)
  assert.equal(calls.length, 3)
  assert.equal(calls[1].url, '/api/auth/refresh/')
  assert.equal(calls[1].init.credentials, 'include')
  assert.equal(calls[1].init.body, '{}')
  assert.equal(calls[2].init.credentials, 'include')
})

test('concurrent 401s share a single refresh', async () => {
  reset()
  let refreshCalls = 0
  stubFetch((url) => {
    if (url.endsWith('/auth/refresh/')) {
      refreshCalls++
      return jsonResponse(200, { access: 'a2' })
    }
    return refreshCalls > 0 ? jsonResponse(200) : jsonResponse(401)
  })

  const [a, b] = await Promise.all([authedFetch('/api/a/'), authedFetch('/api/b/')])
  assert.equal(a.status, 200)
  assert.equal(b.status, 200)
  assert.equal(refreshCalls, 1)
})

test('a failed refresh returns the original 401', async () => {
  reset()
  stubFetch((url) => (url.endsWith('/auth/refresh/') ? jsonResponse(500) : jsonResponse(401)))

  const res = await authedFetch('/api/things/')
  assert.equal(res.status, 401)
  assert.equal(calls.length, 2)
})

test('requests without a session marker never trigger a refresh', async () => {
  reset()
  store.delete('session_uid')
  stubFetch(() => jsonResponse(401))
  const res = await authedFetch('/api/public/')
  assert.equal(res.status, 401)
  assert.equal(calls.length, 1)
})

test('a second 401 after refresh is returned, not retried', async () => {
  reset()
  stubFetch((url) => (url.endsWith('/auth/refresh/') ? jsonResponse(200, { access: 'a2' }) : jsonResponse(401)))

  const res = await authedFetch('/api/things/')
  assert.equal(res.status, 401)
  assert.equal(calls.length, 3)
})

test('an account switch mid-request blocks the retry', async () => {
  reset()
  stubFetch((url) => {
    if (url.endsWith('/auth/refresh/')) return jsonResponse(200, { access: 'a9' })
    store.set('session_uid', '9')
    return jsonResponse(401)
  })

  const res = await authedFetch('/api/things/')
  assert.equal(res.status, 401)
  assert.equal(calls.length, 1)
})

test('a session change during refresh blocks the retry', async () => {
  reset()
  stubFetch((url) => {
    if (url.endsWith('/auth/refresh/')) {
      store.set('session_uid', '9')
      return jsonResponse(200, { access: 'a9' })
    }
    return jsonResponse(401)
  })

  const res = await authedFetch('/api/things/')
  assert.equal(res.status, 401)
  assert.equal(calls.length, 2)
})
