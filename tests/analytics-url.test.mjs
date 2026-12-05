import assert from 'node:assert/strict'
import { test } from 'node:test'

const { sanitizeAnalyticsPath, sanitizeAnalyticsUrl, scrubExceptionText } = await import('../lib/analytics.ts')

test('strips query string and hash from absolute URLs', () => {
  assert.equal(
    sanitizeAnalyticsUrl('https://app.evonaire.ai/auth/reset-password?token=sekret#frag'),
    'https://app.evonaire.ai/auth/reset-password',
  )
  assert.equal(
    sanitizeAnalyticsUrl('https://app.evonaire.ai/activate?code=abc123'),
    'https://app.evonaire.ai/activate',
  )
  assert.equal(
    sanitizeAnalyticsUrl('https://app.evonaire.ai/member/payment-success?session_id=xyz'),
    'https://app.evonaire.ai/member/payment-success',
  )
})

test('masks the claim token segment on verify URLs', () => {
  assert.equal(
    sanitizeAnalyticsUrl('https://app.evonaire.ai/verify/u7Kx9Qp2/?ref=mail'),
    'https://app.evonaire.ai/verify/[token]/',
  )
  assert.equal(sanitizeAnalyticsPath('/verify/u7Kx9Qp2/'), '/verify/[token]/')
  assert.equal(sanitizeAnalyticsPath('/verify/'), '/verify/')
})

test('leaves ordinary URLs intact', () => {
  assert.equal(
    sanitizeAnalyticsUrl('https://app.evonaire.ai/member/ritual/12'),
    'https://app.evonaire.ai/member/ritual/12',
  )
})

test('returns unparsable input unchanged', () => {
  assert.equal(sanitizeAnalyticsUrl('not a url'), 'not a url')
})

test('scrubs emails and JWT-shaped strings from exception text', () => {
  assert.equal(
    scrubExceptionText('login failed for user@example.com with token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'),
    'login failed for [email] with token [token]',
  )
  assert.equal(scrubExceptionText('plain stack frame line'), 'plain stack frame line')
})
