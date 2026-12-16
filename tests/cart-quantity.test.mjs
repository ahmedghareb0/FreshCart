import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canIncreaseCartQuantity,
  isValidCartQuantity,
  canSetCartQuantity,
  canUpdateCartQuantity,
} from '../src/utils/cart.ts'

test('accepts only safe positive whole-number cart quantities', () => {
  for (const count of [1, 2, Number.MAX_SAFE_INTEGER]) {
    assert.equal(isValidCartQuantity(count), true)
  }

  for (const count of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(isValidCartQuantity(count), false)
  }
})

test('allows increasing quantity only when the next unit is in stock', () => {
  assert.equal(canIncreaseCartQuantity(2, 3), true)
  assert.equal(canIncreaseCartQuantity(2, 2), false)
  assert.equal(canIncreaseCartQuantity(2, 2.5), false)
  assert.equal(canIncreaseCartQuantity(2, Number.NaN), false)
})

test('allows reductions but rejects increases when stock is missing or invalid', () => {
  assert.equal(canSetCartQuantity(1, 2, undefined), true)
  assert.equal(canSetCartQuantity(3, 2, 5), true)
  assert.equal(canSetCartQuantity(3, 2, undefined), false)
  assert.equal(canSetCartQuantity(3, 2, Number.NaN), false)
  assert.equal(canSetCartQuantity(3, 2, Number.POSITIVE_INFINITY), false)
  assert.equal(canSetCartQuantity(3, 2, -1), false)
  assert.equal(canSetCartQuantity(2, 2, 1), false)
})

test('requires a cart item before validating its stock and quantity', () => {
  const item = { count: 2, product: { quantity: 5 } }

  assert.equal(canUpdateCartQuantity(item, 3), true)
  assert.equal(canUpdateCartQuantity(item, 6), false)
  assert.equal(canUpdateCartQuantity(undefined, 1), false)
  assert.equal(
    canUpdateCartQuantity({ count: 2, product: { quantity: undefined } }, 1),
    true,
  )
  assert.equal(
    canUpdateCartQuantity({ count: 2, product: { quantity: undefined } }, 3),
    false,
  )
})
