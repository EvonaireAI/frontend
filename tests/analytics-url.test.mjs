import assert from 'node:assert/strict'
import { test } from 'node:test'

const { sanitizeAnalyticsPath, sanitizeAnalyticsUrl } = await import('../lib/analytics.ts')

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
