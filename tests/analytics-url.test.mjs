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
  const jwtLike = [
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
    'eyJzdWIiOiIxMjM0NTY3ODkwIn0',
    'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
  ].join('.')
  assert.equal(
    scrubExceptionText(`login failed for user@example.com with token ${jwtLike}`),
    'login failed for [email] with token [token]',
  )
  assert.equal(scrubExceptionText('plain stack frame line'), 'plain stack frame line')
})

test('scrubs single-segment secrets but keeps UUIDs readable', () => {
  assert.equal(
    scrubExceptionText('checkout failed for cs_live_51NzExampleSessionIdWithEnoughChars1234567890'),
    'checkout failed for [token]',
  )
  assert.equal(
    scrubExceptionText('order 8fee0b90-cfa9-4a83-b0be-ea00ea046e44 not found'),
    'order 8fee0b90-cfa9-4a83-b0be-ea00ea046e44 not found',
  )
})

test('scrubs credential-bearing URLs inside exception text', () => {
  assert.equal(
    scrubExceptionText('request failed: https://app.evonaire.ai/auth/reset-password?token=sekret'),
    'request failed: https://app.evonaire.ai/auth/reset-password',
  )
  assert.equal(
    scrubExceptionText('verify failed for https://app.evonaire.ai/verify/u7Kx9Qp2/?ref=mail'),
    'verify failed for https://app.evonaire.ai/verify/[token]/',
  )
  assert.equal(
    scrubExceptionText('relative link /verify/u7Kx9Qp2/ rejected'),
    'relative link /verify/[token]/ rejected',
  )
})
