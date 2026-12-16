import assert from 'node:assert/strict'
import test from 'node:test'
import {
  addAddress,
  deleteAddress,
  getAddress,
  getAddresses,
} from '../src/services/address.service.ts'
import { ApiError } from '../src/services/api.ts'

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function address(overrides = {}) {
  return {
    _id: 'address-1',
    name: 'Home',
    details: '12 Main Street',
    phone: '01000000000',
    city: 'Cairo',
    ...overrides,
  }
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

test('parses supported address list envelopes and optional postal code', async () => {
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    assert.equal(url.pathname, '/api/v1/addresses')
    assert.equal(init?.method ?? 'GET', 'GET')
    assert.equal(new Headers(init?.headers).get('token'), 'mock-address-token')
    return response({ data: [address({ postalCode: '11511' })] })
  }, async () => {
    assert.deepEqual(
      await getAddresses('mock-address-token'),
      [address({ postalCode: '11511' })],
    )
  })
})

test('accepts a direct address array and rejects unsupported address responses', async () => {
  await withMockFetch(async () => response([address()]), async () => {
    assert.deepEqual(await getAddresses('mock-address-token'), [address()])
  })

  await withMockFetch(async () => response({ data: [{ ...address(), city: 3 }] }), async () => {
    await assert.rejects(getAddresses('mock-address-token'), /unsupported structure/i)
  })

  await withMockFetch(async () => response({ addresses: [address()] }), async () => {
    await assert.rejects(getAddresses('mock-address-token'), /unsupported structure/i)
  })
})

test('loads an address detail through the documented ID route', async () => {
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    assert.equal(url.pathname, '/api/v1/addresses/address%2Fdetail')
    assert.equal(new Headers(init?.headers).get('token'), 'detail-token')
    return response({ data: address({ _id: 'address/detail' }) })
  }, async () => {
    assert.deepEqual(
      await getAddress('detail-token', 'address/detail'),
      address({ _id: 'address/detail' }),
    )
  })
})

test('submits the existing address body and deletes through the documented routes', async () => {
  const input = {
    name: 'Office',
    details: '4 Side Street',
    phone: '01012345678',
    city: 'Giza',
  }
  await withMockFetch(async (request, init) => {
    const url = new URL(request.toString())
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('token'), 'address-write-token')
    if (init?.method === 'POST') {
      assert.equal(url.pathname, '/api/v1/addresses')
      assert.deepEqual(JSON.parse(String(init.body)), input)
      return response({ message: 'Address added' })
    }
    assert.equal(init?.method, 'DELETE')
    assert.equal(url.pathname, '/api/v1/addresses/address-to-delete')
    return response({ message: 'Address deleted' })
  }, async () => {
    await addAddress('address-write-token', input)
    await deleteAddress('address-write-token', 'address-to-delete')
  })
})

test('surfaces unauthorized responses as API errors', async () => {
  await withMockFetch(async () => response({ message: 'Unauthorized' }, 401), async () => {
    await assert.rejects(
      getAddresses('expired-address-token'),
      (error) => error instanceof ApiError && error.status === 401,
    )
  })
})
