import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ApiError,
  NetworkError,
  apiRequest,
} from '../src/services/api.ts'

async function withMockFetch(mockFetch, run) {
  const originalFetch = globalThis.fetch
  const requests = []

  globalThis.fetch = async (input, init) => {
    requests.push({ url: new URL(input), init })
    return mockFetch(input, init)
  }

  try {
    await run(requests)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('builds API v1 URLs and sends the custom token header', async () => {
  await withMockFetch(
    async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
    async (requests) => {
      const response = await apiRequest('products', {
        token: 'mock-token',
        query: { page: 2, 'price[gte]': 10 },
      })

      assert.deepEqual(response, { data: [] })
      assert.equal(requests.length, 1)
      assert.equal(requests[0].url.origin, 'https://ecommerce.routemisr.com')
      assert.equal(requests[0].url.pathname, '/api/v1/products')
      assert.equal(requests[0].url.searchParams.get('page'), '2')
      assert.equal(requests[0].url.searchParams.get('price[gte]'), '10')
      assert.equal(new Headers(requests[0].init.headers).get('token'), 'mock-token')
      assert.equal(new Headers(requests[0].init.headers).has('authorization'), false)
    },
  )
})

test('preserves explicit API v2 paths and serializes JSON request bodies', async () => {
  await withMockFetch(
    async () => new Response(JSON.stringify({ message: 'mock success' }), { status: 200 }),
    async (requests) => {
      await apiRequest('/api/v2/cart', {
        method: 'POST',
        token: 'mock-token',
        body: { productId: 'mock-product-id' },
      })

      assert.equal(requests[0].url.pathname, '/api/v2/cart')
      assert.equal(requests[0].init.method, 'POST')
      assert.deepEqual(JSON.parse(requests[0].init.body), {
        productId: 'mock-product-id',
      })
      assert.equal(
        new Headers(requests[0].init.headers).get('content-type'),
        'application/json',
      )
    },
  )
})

test('does not set a Content-Type for FormData bodies', async () => {
  await withMockFetch(
    async () => new Response('{}', { status: 200 }),
    async (requests) => {
      const body = new FormData()
      body.append('image', 'mock-image')

      await apiRequest('upload', { method: 'POST', body })

      assert.equal(requests[0].init.body, body)
      assert.equal(new Headers(requests[0].init.headers).has('content-type'), false)
    },
  )
})

test('preserves structured HTTP errors and wraps network failures', async () => {
  await withMockFetch(
    async () => new Response(JSON.stringify({ message: 'unauthorized' }), { status: 401 }),
    async () => {
      await assert.rejects(apiRequest('protected'), (error) => {
        assert.ok(error instanceof ApiError)
        assert.equal(error.status, 401)
        assert.deepEqual(error.responseBody, { message: 'unauthorized' })
        return true
      })
    },
  )

  await withMockFetch(
    async () => {
      throw new Error('offline')
    },
    async () => {
      await assert.rejects(apiRequest('products'), (error) => {
        assert.ok(error instanceof NetworkError)
        assert.equal(error.originalError.message, 'offline')
        return true
      })
    },
  )
})

test('passes abort errors through without classifying them as network failures', async () => {
  const abortError = new DOMException('The request was aborted.', 'AbortError')

  await withMockFetch(
    async () => {
      throw abortError
    },
    async () => {
      await assert.rejects(apiRequest('products'), (error) => error === abortError)
    },
  )
})
