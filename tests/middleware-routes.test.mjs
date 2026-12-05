import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// middleware.ts holds two lists with different jobs: the prefixes it gates
// and the matcher Next uses to decide whether the middleware runs at all.
// The matcher is now a catch-all because the CSP is per-request: a route
// the matcher skips would be served with no CSP at all. `next/server`
// does not resolve under plain Node, so the guard reads the source.

const source = readFileSync(new URL('../middleware.ts', import.meta.url), 'utf8')

function stringsInArrayAfter(marker) {
  const markerAt = source.indexOf(marker)
  assert.notEqual(markerAt, -1, `middleware.ts no longer contains ${marker}`)
  const open = source.indexOf('[', markerAt)
  const close = source.indexOf(']', open)
  assert.ok(open !== -1 && close > open, `no array literal after ${marker}`)
  return [...source.slice(open, close).matchAll(/"([^"]*)"/g)].map((match) => match[1])
}

test('matcher is a catch-all so every HTML route gets the CSP', () => {
  const matcher = stringsInArrayAfter('matcher:')
  assert.deepEqual(matcher, ['/((?!_next/).*)'])
})

test('protected prefixes are still gated inside the middleware body', () => {
  const routes = stringsInArrayAfter('const protectedRoutes')
  assert.ok(routes.length > 0, 'protectedRoutes is empty')
  for (const route of routes) {
    assert.ok(source.includes(`pathname.startsWith(route)`), 'prefix check still present')
    assert.ok(route.startsWith('/'), `${route} is an absolute path prefix`)
  }
})

test('neither list repeats an entry', () => {
  for (const [name, marker] of [
    ['protectedRoutes', 'const protectedRoutes'],
    ['matcher', 'matcher:'],
  ]) {
    const values = stringsInArrayAfter(marker)
    assert.equal(new Set(values).size, values.length, `${name} has a duplicate entry`)
  }
})
