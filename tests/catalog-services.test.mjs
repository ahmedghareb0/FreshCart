import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError, InvalidResponseError } from '../src/services/api.ts'
import {
  getBrand,
  getBrands,
} from '../src/services/brands.service.ts'
import {
  getCategories,
  getCategory,
} from '../src/services/categories.service.ts'
import {
  getProduct,
  getProducts,
} from '../src/services/products.service.ts'

const category = {
  _id: '6439d58a0049ad0b52b9003f',
  name: 'Mock Category',
  slug: 'mock-category',
  image: 'https://images.example.test/category.jpg',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-02T00:00:00.000Z',
}

const brand = {
  _id: '64089bbe24b25627a253158b',
  name: 'Mock Brand',
  slug: 'mock-brand',
  image: 'https://images.example.test/brand.jpg',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-02T00:00:00.000Z',
}

const product = {
  _id: '6428ebc6dc1175abc65ca0b9',
  id: '6428ebc6dc1175abc65ca0b9',
  title: 'Mock Product',
  slug: 'mock-product',
  description: 'Mock description',
  quantity: 3,
  price: 149,
  imageCover: 'https://images.example.test/product-cover.jpg',
  images: ['https://images.example.test/product-detail.jpg'],
  sold: 10,
  ratingsAverage: 4.2,
  ratingsQuantity: 7,
  category: {
    _id: category._id,
    name: category.name,
    slug: category.slug,
    image: category.image,
  },
  brand: {
    _id: brand._id,
    name: brand.name,
    slug: brand.slug,
    image: brand.image,
  },
  subcategory: [{
    _id: '6407f1bcb575d3b90bf95797',
    name: 'Mock subcategory',
    slug: 'mock-subcategory',
    category: category._id,
  }],
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-02T00:00:00.000Z',
}

async function withMockFetch(responses, run) {
  const originalFetch = globalThis.fetch
  const requests = []

  globalThis.fetch = async (input, init) => {
    const url = new URL(input)
    requests.push({ url, init })
    const body = responses[url.pathname]
    return new Response(JSON.stringify(body ?? { message: 'not found' }), {
      status: body ? 200 : 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    await run(requests)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('parses product listing and sends supported filtering, sorting, and pagination parameters', async () => {
  const listing = {
    results: 1,
    metadata: { currentPage: 2, numberOfPages: 4, limit: 12, nextPage: 3 },
    data: [product],
  }

  await withMockFetch({ '/api/v1/products': listing }, async (requests) => {
    const response = await getProducts({
      page: 2,
      limit: 12,
      sort: '-price',
      priceGte: 100,
      priceLte: 200,
      brand: brand._id,
      category: category._id,
    })

    assert.equal(response.data[0].title, product.title)
    assert.equal(response.metadata.currentPage, 2)
    assert.equal(requests[0].url.pathname, '/api/v1/products')
    assert.equal(requests[0].url.searchParams.get('page'), '2')
    assert.equal(requests[0].url.searchParams.get('limit'), '12')
    assert.equal(requests[0].url.searchParams.get('sort'), '-price')
    assert.equal(requests[0].url.searchParams.get('price[gte]'), '100')
    assert.equal(requests[0].url.searchParams.get('price[lte]'), '200')
    assert.equal(requests[0].url.searchParams.get('brand'), brand._id)
    assert.equal(requests[0].url.searchParams.get('category[in]'), category._id)
  })
})

test('parses product details and rejects malformed product responses', async () => {
  await withMockFetch({
    '/api/v1/products/6428ebc6dc1175abc65ca0b9': { data: product },
  }, async (requests) => {
    const response = await getProduct(product._id)
    assert.equal(response.data._id, product._id)
    assert.equal(requests[0].url.pathname, `/api/v1/products/${product._id}`)
  })

  await withMockFetch({
    '/api/v1/products/6428ebc6dc1175abc65ca0b9': { data: { _id: product._id } },
  }, async () => {
    await assert.rejects(getProduct(product._id), InvalidResponseError)
  })
})

test('parses category and brand listings and detail envelopes', async () => {
  const listing = (entity) => ({
    results: 1,
    metadata: { currentPage: 1, numberOfPages: 1, limit: 12 },
    data: [entity],
  })
  const responses = {
    '/api/v1/categories': listing(category),
    [`/api/v1/categories/${category._id}`]: { data: category },
    '/api/v1/brands': listing(brand),
    [`/api/v1/brands/${brand._id}`]: { data: brand },
  }

  await withMockFetch(responses, async (requests) => {
    assert.equal((await getCategories(1, 12)).data[0].name, category.name)
    assert.equal((await getCategory(category._id)).data._id, category._id)
    assert.equal((await getBrands(1, 12)).data[0].name, brand.name)
    assert.equal((await getBrand(brand._id)).data._id, brand._id)
    assert.deepEqual(
      requests.map(({ url }) => url.pathname),
      [
        '/api/v1/categories',
        `/api/v1/categories/${category._id}`,
        '/api/v1/brands',
        `/api/v1/brands/${brand._id}`,
      ],
    )
  })
})

test('surfaces missing catalog entities as API errors', async () => {
  await withMockFetch({}, async () => {
    await assert.rejects(getCategory('64089bbe24b25627a253158b'), (error) => {
      assert.ok(error instanceof ApiError)
      assert.equal(error.status, 404)
      return true
    })
  })
})
