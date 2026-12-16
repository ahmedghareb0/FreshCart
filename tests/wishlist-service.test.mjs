import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addToWishlist,
  getWishlist,
  removeFromWishlist,
} from '../src/services/wishlist.service.ts'

test('uses mocked API requests for wishlist loading and mutations', async () => {
  const originalFetch = globalThis.fetch
  const requests = []

  globalThis.fetch = async (input, init) => {
    requests.push({ url: new URL(input), init })
    return new Response(JSON.stringify({ message: 'mock success' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const token = 'mock-token'
    const productId = 'mock-product-id'

    await getWishlist(token)
    await addToWishlist(token, productId)
    await removeFromWishlist(token, productId)

    assert.deepEqual(
      requests.map(({ url, init }) => ({
        path: url.pathname,
        method: init.method ?? 'GET',
        token: new Headers(init.headers).get('token'),
      })),
      [
        { path: '/api/v1/wishlist', method: 'GET', token },
        { path: '/api/v1/wishlist', method: 'POST', token },
        { path: `/api/v1/wishlist/${productId}`, method: 'DELETE', token },
      ],
    )
    assert.deepEqual(JSON.parse(requests[1].init.body), { productId })
    assert.equal(requests[2].init.body, undefined)
  } finally {
    globalThis.fetch = originalFetch
  }
})
