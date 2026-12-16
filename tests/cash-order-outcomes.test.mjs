import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import {
  CASH_ORDER_OUTCOME_LOCK_NAME,
  createCashOrderOutcomeRegistry,
  getCashCartSnapshotKey,
} from '../src/utils/cash-order-outcomes.ts'

const storedValues = new Map()
const lockCalls = []
const lockQueues = new Map()
const storage = {
  getItem(key) {
    return storedValues.get(key) ?? null
  },
  setItem(key, value) {
    storedValues.set(key, String(value))
  },
}
const locks = {
  request(name, options, callback) {
    lockCalls.push({ name, mode: options.mode })
    const previous = lockQueues.get(name) ?? Promise.resolve()
    const operation = previous.then(() =>
      callback({ name, mode: options.mode }),
    )
    lockQueues.set(name, operation.then(() => undefined, () => undefined))
    return operation
  },
}

const originalStorageDescriptor =
  Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const originalNavigatorDescriptor =
  Object.getOwnPropertyDescriptor(globalThis, 'navigator')

Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: storage,
})
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { locks },
})

beforeEach(() => {
  storedValues.clear()
  lockCalls.length = 0
  lockQueues.clear()
})

after(() => {
  if (originalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor)
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage')
  }
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, 'navigator', originalNavigatorDescriptor)
  } else {
    Reflect.deleteProperty(globalThis, 'navigator')
  }
})

function snapshot(items, cartId = 'cart-a') {
  return getCashCartSnapshotKey({
    cartId,
    items: items.map(({ productId, count = 1, price = 12 }) => ({
      _id: `line-${productId}`,
      product: { _id: productId },
      count,
      price,
      subtotal: count * price,
    })),
  })
}

function oneItem(productId, count = 1, price = 12) {
  return [{ productId, count, price }]
}

test('Cash marker persists before an attempt and blocks a new runtime', async () => {
  const firstRuntime = createCashOrderOutcomeRegistry()
  const userId = 'cash-persistent-user'
  const first = await firstRuntime.reserveCashOrder(
    userId,
    snapshot(oneItem('first-product')),
  )
  assert.equal(first.status, 'reserved')
  assert.equal(firstRuntime.getCashOrderOutcome(userId)?.status, 'pending')

  const nextRuntime = createCashOrderOutcomeRegistry()
  assert.equal((await nextRuntime.loadCashOrderOutcome(userId)).status, 'ready')
  assert.equal(nextRuntime.getCashOrderOutcome(userId)?.status, 'pending')
  assert.deepEqual(
    await nextRuntime.reserveCashOrder(
      userId,
      snapshot(oneItem('different-product')),
    ),
    { status: 'blocked', reason: 'outcome-pending' },
  )
  const serialized = [...storedValues.values()].join('')
  assert.doesNotMatch(serialized, /token|address|phone/i)
  assert.ok(lockCalls.length >= 2)
  assert.ok(lockCalls.every((call) =>
    call.name === CASH_ORDER_OUTCOME_LOCK_NAME && call.mode === 'exclusive'))
})

test('partial or total cart changes never release a Cash marker', async () => {
  const registry = createCashOrderOutcomeRegistry()
  const userId = 'cash-no-snapshot-retry-user'
  const original = snapshot(oneItem('product-a'))
  const reservation = await registry.reserveCashOrder(userId, original)
  assert.equal(reservation.status, 'reserved')
  if (reservation.status !== 'reserved') {
    return
  }
  await registry.markCashOrderSucceeded(userId, reservation.attemptId)
  const reloadedRuntime = createCashOrderOutcomeRegistry()
  assert.equal((await reloadedRuntime.loadCashOrderOutcome(userId)).status, 'ready')
  assert.equal(reloadedRuntime.getCashOrderOutcome(userId)?.status, 'succeeded')

  const changedSnapshots = [
    snapshot(oneItem('product-b')),
    snapshot(oneItem('product-a', 2)),
    snapshot(oneItem('product-a', 1, 25)),
    snapshot([
      { productId: 'product-a' },
      { productId: 'product-b' },
    ]),
    snapshot(oneItem('product-a'), 'different-cart-id'),
    snapshot(oneItem('entirely-different-product'), 'new-cart-id'),
  ]

  for (const changedSnapshot of changedSnapshots) {
    assert.deepEqual(
      await reloadedRuntime.reserveCashOrder(userId, changedSnapshot),
      { status: 'blocked', reason: 'outcome-succeeded' },
    )
  }
  assert.equal(reloadedRuntime.getCashOrderOutcome(userId)?.status, 'succeeded')
})

test('cross-runtime reservations serialize and isolate distinct users', async () => {
  const firstTab = createCashOrderOutcomeRegistry()
  const secondTab = createCashOrderOutcomeRegistry()
  const userId = 'cash-cross-tab-user'
  const [first, second] = await Promise.all([
    firstTab.reserveCashOrder(userId, snapshot(oneItem('item-a'))),
    secondTab.reserveCashOrder(userId, snapshot(oneItem('item-b'))),
  ])
  assert.equal(
    [first, second].filter((result) => result.status === 'reserved').length,
    1,
  )
  assert.equal(
    [first, second].filter((result) => result.status === 'blocked').length,
    1,
  )
  const otherUser = await secondTab.reserveCashOrder(
    'cash-other-user',
    snapshot(oneItem('other-item')),
  )
  assert.equal(otherUser.status, 'reserved')
  if (first.status === 'reserved') {
    await secondTab.markCashOrderSucceeded(userId, otherUser.attemptId)
    assert.equal(firstTab.getCashOrderOutcome(userId)?.status, 'pending')
  }
  assert.ok(lockCalls.every((call) =>
    call.name === CASH_ORDER_OUTCOME_LOCK_NAME && call.mode === 'exclusive'))
})

test('unknown remains blocking and late outcomes are attempt-scoped', async () => {
  const registry = createCashOrderOutcomeRegistry()
  const userA = 'cash-late-response-user-a'
  const userB = 'cash-late-response-user-b'
  const first = await registry.reserveCashOrder(userA, snapshot(oneItem('a')))
  const second = await registry.reserveCashOrder(userB, snapshot(oneItem('b')))
  assert.equal(first.status, 'reserved')
  assert.equal(second.status, 'reserved')
  if (first.status !== 'reserved' || second.status !== 'reserved') {
    return
  }

  await registry.markCashOrderOutcomeUnknown(userA, first.attemptId)
  const reloadedRuntime = createCashOrderOutcomeRegistry()
  assert.equal((await reloadedRuntime.loadCashOrderOutcome(userA)).status, 'ready')
  assert.equal(reloadedRuntime.getCashOrderOutcome(userA)?.status, 'unknown')
  assert.deepEqual(
    await reloadedRuntime.reserveCashOrder(userA, snapshot(oneItem('new-a'))),
    { status: 'blocked', reason: 'outcome-unknown' },
  )
  assert.equal(
    await reloadedRuntime.markCashOrderSucceeded(userB, first.attemptId),
    false,
  )
  assert.equal(registry.getCashOrderOutcome(userB)?.status, 'pending')
  assert.equal(registry.getCashOrderOutcome(userA)?.status, 'unknown')

  await registry.markCashOrderSucceeded(userA, first.attemptId)
  assert.equal(registry.getCashOrderOutcome(userA)?.status, 'succeeded')
  assert.deepEqual(
    await registry.reserveCashOrder(userA, snapshot(oneItem('new-a'))),
    { status: 'blocked', reason: 'outcome-succeeded' },
  )
})

test('different users have independent persistent outcomes', async () => {
  const registry = createCashOrderOutcomeRegistry()
  const first = await registry.reserveCashOrder(
    'cash-user-a',
    snapshot(oneItem('product-a')),
  )
  const second = await registry.reserveCashOrder(
    'cash-user-b',
    snapshot(oneItem('product-b')),
  )
  assert.equal(first.status, 'reserved')
  assert.equal(second.status, 'reserved')
  if (first.status === 'reserved' && second.status === 'reserved') {
    await registry.markCashOrderOutcomeUnknown('cash-user-a', first.attemptId)
    assert.equal(registry.getCashOrderOutcome('cash-user-a')?.status, 'unknown')
    assert.equal(registry.getCashOrderOutcome('cash-user-b')?.status, 'pending')
  }
})

test('storage and Web Lock failures fail closed', async () => {
  const registry = createCashOrderOutcomeRegistry()
  const userId = 'cash-fail-closed-user'
  const originalSetItem = storage.setItem
  storage.setItem = () => {
    throw new Error('mock quota failure')
  }
  assert.deepEqual(
    await registry.reserveCashOrder(userId, snapshot(oneItem('item-a'))),
    { status: 'blocked', reason: 'registry-unavailable' },
  )
  storage.setItem = originalSetItem

  const storageDescriptor =
    Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('mock localStorage getter failure')
    },
  })
  assert.deepEqual(
    await registry.reserveCashOrder(userId, snapshot(oneItem('item-b'))),
    { status: 'blocked', reason: 'registry-unavailable' },
  )
  Object.defineProperty(globalThis, 'localStorage', storageDescriptor)

  const navigatorDescriptor =
    Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {},
  })
  assert.deepEqual(
    await registry.reserveCashOrder(userId, snapshot(oneItem('item-c'))),
    { status: 'blocked', reason: 'registry-unavailable' },
  )

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      locks: {
        request: () => Promise.reject(new Error('mock lock failure')),
      },
    },
  })
  assert.deepEqual(
    await registry.reserveCashOrder(userId, snapshot(oneItem('item-d'))),
    { status: 'blocked', reason: 'registry-unavailable' },
  )
  Object.defineProperty(globalThis, 'navigator', navigatorDescriptor)
})
