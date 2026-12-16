import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getUserOrders,
  parseUserOrders,
} from '../src/services/order-history.service.ts'
import { ApiError } from '../src/services/api.ts'

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function withMockFetch(mockFetch, run) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = mockFetch
  try {
    await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('parses supported order-list shapes and preserves only available fields', () => {
  const order = {
    _id: 'order-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    status: 'delivered',
    isPaid: true,
    paymentMethodType: 'cash',
    totalOrderPrice: 42,
    cartItems: [
      {
        count: 2,
        price: 21,
        product: {
          _id: 'product-1',
          title: 'Test product',
          imageCover: 'https://images.example.test/product.jpg',
        },
      },
    ],
  }
  const expected = [{
    id: 'order-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    status: 'delivered',
    isPaid: true,
    paymentMethod: 'cash',
    total: 42,
    products: [{
      id: 'product-1',
      title: 'Test product',
      image: 'https://images.example.test/product.jpg',
      count: 2,
      price: 21,
    }],
  }]

  assert.deepEqual(parseUserOrders([order]), expected)
  assert.deepEqual(parseUserOrders({ data: [order] }), expected)
  assert.deepEqual(parseUserOrders([{ _id: 'minimal-order' }]), [{
    id: 'minimal-order',
    createdAt: null,
    status: null,
    isPaid: null,
    paymentMethod: null,
    total: null,
    products: [],
  }])
})

test('rejects unsupported order envelopes and malformed orders', () => {
  assert.throws(() => parseUserOrders({ orders: [] }), /valid order list/i)
  assert.throws(() => parseUserOrders({ data: [{ totalOrderPrice: 4 }] }), /valid ID/i)
})

test('loads orders only from the authenticated-user endpoint with the custom token header', async () => {
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    assert.equal(url.pathname, '/api/v1/orders/user/user-42')
    assert.equal(init?.method ?? 'GET', 'GET')
    assert.equal(new Headers(init?.headers).get('token'), 'orders-token')
    return response({ data: [{ _id: 'order-42' }] })
  }, async () => {
    assert.deepEqual(
      await getUserOrders('orders-token', ' user-42 '),
      [{
        id: 'order-42',
        createdAt: null,
        status: null,
        isPaid: null,
        paymentMethod: null,
        total: null,
        products: [],
      }],
    )
  })
})

test('rejects missing user identity before making a request', async () => {
  let fetchCount = 0
  await withMockFetch(async () => {
    fetchCount += 1
    return response([])
  }, async () => {
    await assert.rejects(getUserOrders('orders-token', '  '), /valid user ID/i)
  })
  assert.equal(fetchCount, 0)
})

test('surfaces API authorization and server errors', async () => {
  for (const status of [401, 503]) {
    await withMockFetch(async () => response({ message: 'Request failed' }, status), async () => {
      await assert.rejects(
        getUserOrders('orders-token', 'user-42'),
        (error) => error instanceof ApiError && error.status === status,
      )
    })
  }
})
