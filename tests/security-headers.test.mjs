import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import test from 'node:test'

// The CSP moved out of next.config.mjs into middleware.ts + lib/csp.ts so
// script-src can carry a per-request nonce. These tests pin the directive
// set the builder emits for each API/analytics configuration.

const { buildContentSecurityPolicy } = await import('../lib/csp.ts')

function policyFor(apiBase, posthogHost) {
  const csp = buildContentSecurityPolicy({
    nonce: 'test-nonce',
    apiBase,
    posthogHost,
  })
  const entries = csp.split(';').map((directive) => directive.trim().split(/\s+/))
  const policy = new Map(entries.map(([name, ...sources]) => [name, sources]))
  assert.equal(policy.size, entries.length, 'no duplicate directives')
  return policy
}

for (const apiBase of [undefined, '/api', '/custom/api']) {
  test(`same-origin API configuration: ${String(apiBase)}`, () => {
    const policy = policyFor(apiBase)
    // 'self' plus the default PostHog ingest origin; no API origin leaks in.
    assert.deepEqual(policy.get('connect-src'), ["'self'", 'https://us.i.posthog.com'])
    assert.deepEqual(policy.get('img-src').slice(0, 3), ["'self'", 'data:', 'blob:'])
  })
}

for (const apiBase of ['https://api.example.test/api/', 'http://localhost:8000/api/']) {
  test(`absolute API configuration: ${apiBase}`, () => {
    const origin = new URL(apiBase).origin
    const policy = policyFor(apiBase)
    assert.ok(policy.get('connect-src').includes(origin))
    assert.ok(policy.get('img-src').includes(origin))
    assert.ok(policy.get('media-src').includes(origin))
    assert.ok(!policy.get('connect-src').includes(apiBase), 'allow an origin, not a path')
  })
}

test('invalid API configuration does not broaden network access', () => {
  const connect = policyFor('not a URL').get('connect-src')
  assert.deepEqual(connect.filter((s) => s.startsWith('http')), ['https://us.i.posthog.com'])
})

test('PostHog ingest host is allowed for connect and img', () => {
  const policy = policyFor(undefined, 'https://eu.i.posthog.com')
  assert.ok(policy.get('connect-src').includes('https://eu.i.posthog.com'))
  assert.ok(policy.get('img-src').includes('https://eu.i.posthog.com'))
  assert.ok(!policy.get('connect-src').includes('us.i.posthog.com'))
})

test('script-src uses a nonce and strict-dynamic, never unsafe-inline', () => {
  const script = policyFor().get('script-src')
  assert.ok(script.includes("'nonce-test-nonce'"))
  assert.ok(script.includes("'strict-dynamic'"))
  assert.ok(script.includes("'self'"))
  assert.ok(!script.includes("'unsafe-inline'"), 'inline scripts must require the nonce')
  assert.ok(!script.includes("'unsafe-eval'"), 'eval stays banned outside dev')
})

test('dev mode permits eval for the dev toolchain', () => {
  const csp = buildContentSecurityPolicy({ nonce: 'n', isDev: true })
  assert.ok(csp.includes("'unsafe-eval'"))
})

test('embedding, object and form restrictions remain explicit', () => {
  const policy = policyFor()
  for (const [name, expected] of Object.entries({
    'default-src': ["'self'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
    'frame-src': ['https://docs.google.com'],
  })) assert.deepEqual(policy.get(name), expected, name)
})

test('static headers keep the non-CSP security headers without duplicates', () => {
  const env = { ...process.env }
  const routes = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    import config from './next.config.mjs'
    console.log(JSON.stringify(await config.headers()))
  `], { env, encoding: 'utf8' }))
  for (const { headers } of routes) {
    const names = headers.map(({ key }) => key.toLowerCase())
    assert.equal(new Set(names).size, names.length)
    for (const name of names) {
      assert.notEqual(name, 'content-security-policy', 'CSP is middleware-owned now')
    }
  }
  const flat = routes.flatMap(({ headers }) => headers.map(({ key }) => key.toLowerCase()))
  for (const name of ['x-frame-options', 'x-content-type-options', 'referrer-policy',
    'strict-transport-security', 'permissions-policy']) assert.ok(flat.includes(name), name)
})
