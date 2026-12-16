import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getLoginRedirectHref,
  getRequestedPathFromSearch,
} from '../src/utils/auth-routes.ts'

test('reads an internal redirect path including its query and hash', () => {
  assert.equal(
    getRequestedPathFromSearch('?notice=session-expired&redirect=%2Fcart%3Fview%3Dfull%23items'),
    '/cart?view=full#items',
  )
})

test('rejects external and malformed redirect paths', () => {
  for (const search of [
    '?redirect=https%3A%2F%2Fexample.test',
    '?redirect=%2F%2Fexample.test',
    '?redirect=%2F%5Cexample.test',
    '?redirect=%2F%0Alogin',
    '',
  ]) {
    assert.equal(getRequestedPathFromSearch(search), null)
  }
})

test('builds a safe sign-in link preserving the full internal destination', () => {
  assert.equal(
    getLoginRedirectHref('/orders?page=2&status=shipped#recent'),
    '/login?redirect=%2Forders%3Fpage%3D2%26status%3Dshipped%23recent',
  )
})

test('falls back to the home path for unsafe sign-in destinations', () => {
  for (const destination of [
    'https://example.test/orders',
    '//example.test/orders',
    '/\\example.test/orders',
    '/orders\n',
  ]) {
    assert.equal(getLoginRedirectHref(destination), '/login?redirect=%2F')
  }
})
