import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { useEffect, useState } from 'react'
import { Window } from 'happy-dom'
import type { CheckoutReadinessCart } from '../src/utils/checkout-readiness'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function productLine(
  productId: string,
  title: string,
  options: { count?: number; price?: number } = {},
) {
  const count = options.count ?? 1
  const price = options.price ?? 12
  return {
    _id: `line-${productId}`,
    count,
    price,
    subtotal: count * price,
    product: {
      _id: productId,
      id: productId,
      title,
      slug: productId,
      quantity: 5,
      imageCover: 'https://images.example.test/product.jpg',
      category: { name: 'Test category' },
      brand: {},
      ratingsAverage: 4,
      subcategory: [],
    },
  }
}

function cartResponse(
  productId?: string,
  title?: string,
  options: {
    cartId?: string
    count?: number
    price?: number
    products?: ReturnType<typeof productLine>[]
  } = {},
) {
  return {
    data: {
      _id: options.cartId ?? 'mock-cart-id',
      products: options.products ?? (
        productId && title
          ? [productLine(productId, title, options)]
          : []
      ),
    },
  }
}

function addressesResponse(addresses = [
  {
    _id: 'mock-address-id',
    name: 'Home',
    details: 'Mock delivery address',
    phone: '01000000000',
    city: 'Cairo',
  },
]) {
  return {
    data: addresses,
  }
}

const browser = new Window({ url: 'http://localhost:3000' })
const lockQueues = new Map<string, Promise<unknown>>()
const lockRequests: Array<{ name: string; mode: LockMode }> = []
const authLocks = {
  request<T>(
    name: string,
    options: LockOptions,
    callback: LockGrantedCallback<T>,
  ): Promise<T> {
    const mode = options.mode ?? 'exclusive'
    lockRequests.push({ name, mode })
    const previous = lockQueues.get(name) ?? Promise.resolve()
    const operation = previous.then(() =>
      callback({ name, mode } as Lock),
    )
    lockQueues.set(name, operation.then(() => undefined, () => undefined))
    return operation
  },
}
Object.defineProperty(browser.navigator, 'locks', {
  configurable: true,
  value: authLocks,
})
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: browser,
})
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: browser.navigator,
})
Object.defineProperty(globalThis, 'self', {
  configurable: true,
  value: browser,
})
Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: browser.document,
})
Object.defineProperty(globalThis, 'HTMLElement', {
  configurable: true,
  value: browser.HTMLElement,
})
Object.defineProperty(globalThis, 'MouseEvent', {
  configurable: true,
  value: browser.MouseEvent,
})
Object.defineProperty(globalThis, 'Event', {
  configurable: true,
  value: browser.Event,
})
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: browser.localStorage,
})
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: browser.sessionStorage,
})
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { AuthProvider } = await import('../src/context/AuthContext.tsx')
const { CartProvider } = await import('../src/context/CartContext.tsx')
const { CartPage } = await import('../src/legacy-pages/CartPage.tsx')
const { CheckoutPage } = await import('../src/legacy-pages/CheckoutPage.tsx')
const { AddressesPage } = await import('../src/legacy-pages/AddressesPage.tsx')
const { OrdersPage } = await import('../src/legacy-pages/OrdersPage.tsx')
const { getCheckoutReadinessError } =
  await import('../src/utils/checkout-readiness.ts')
const { useAuth } = await import('../src/context/useAuth.ts')
const { useCart } = await import('../src/context/useCart.ts')
const { parseCartResponse } = await import('../src/services/cart-response.ts')
const { createCashOrderOutcomeRegistry } =
  await import('../src/utils/cash-order-outcomes.ts')
const {
  authSessionStorage,
  AUTH_OPERATION_REVISION_KEY,
  AUTH_STORAGE_KEY,
} = await import('../src/services/auth-session-storage.ts')

type TestHarnessProps = {
  captureLogout?: (logout: () => void) => void
  includeCartPage?: boolean
  includeCheckoutPage?: boolean
  includeAddressesPage?: boolean
  includeOrdersPage?: boolean
  requestTimeoutMs?: number
  strictMode?: boolean
}

function TestHarness({
  captureLogout,
  includeCartPage = false,
  includeCheckoutPage = false,
  includeAddressesPage = false,
  includeOrdersPage = false,
}: TestHarnessProps) {
  const auth = useAuth()
  const cart = useCart()
  const [operationResult, setOperationResult] = useState('')
  const [showCheckout, setShowCheckout] = useState(true)

  useEffect(() => {
    captureLogout?.(auth.logout)
  }, [auth.logout, captureLogout])

  function addProduct() {
    void cart.add('mock-product-id').then((result) => {
      setOperationResult(result.status)
    })
  }

  return (
    <>
      <output data-auth-status>{auth.status}</output>
      <output data-auth-generation>{auth.sessionGeneration}</output>
      <output data-auth-user>{auth.user?.name ?? ''}</output>
      <output data-auth-user-id>{auth.userId ?? ''}</output>
      <output data-cart-pending>{String(cart.mutationPending)}</output>
      <output data-cart-reconciliation>{String(cart.reconciliationRequired)}</output>
      <output data-cart-item>{cart.items[0]?.product.title ?? 'none'}</output>
      <output data-cart-error>{cart.error ?? ''}</output>
      <output data-operation-result>{operationResult}</output>
      <button
        data-login
        onClick={() => {
          void auth.login(
            { email: 'mock@example.test', password: 'mock-password' },
            true,
          ).catch(() => undefined)
        }}
      >
        Login
      </button>
      <button data-logout onClick={auth.logout}>Logout</button>
      <button data-add onClick={addProduct}>Add mock product</button>
      <button data-refresh onClick={() => void cart.refresh().catch(() => undefined)}>
        Refresh mock cart
      </button>
      {includeCartPage && <CartPage />}
      {includeAddressesPage && <AddressesPage />}
      {includeOrdersPage && <OrdersPage />}
      {includeCheckoutPage && (
        <>
          <button
            data-toggle-checkout
            onClick={() => setShowCheckout((visible) => !visible)}
          >
            Toggle checkout
          </button>
          {showCheckout && <CheckoutPage />}
        </>
      )}
    </>
  )
}

function ProviderRemountHarness({
  requestTimeoutMs,
}: {
  requestTimeoutMs?: number
}) {
  const [providerMounted, setProviderMounted] = useState(true)
  return (
    <>
      <button
        data-toggle-cart-provider
        onClick={() => setProviderMounted((mounted) => !mounted)}
      >
        Toggle CartProvider
      </button>
      {providerMounted && (
        <CartProvider requestTimeoutMs={requestTimeoutMs}>
          <CheckoutPage />
        </CartProvider>
      )}
    </>
  )
}

async function settle(delayMs = 0) {
  await React.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs))
  })
}

async function click(container: HTMLElement, selector: string) {
  const element = container.querySelector(selector)
  assert.ok(element, `Missing element ${selector}`)
  await React.act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function submitCheckout(container: HTMLElement) {
  const form = container.querySelector('.checkout-order-form')
  assert.ok(form, 'Missing checkout order form')
  await React.act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle(0)
  })
}

async function submitForm(container: HTMLElement, selector: string) {
  const form = container.querySelector(selector)
  assert.ok(form, `Missing form ${selector}`)
  await React.act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle(0)
  })
}

async function setInputValue(input: HTMLInputElement, value: string) {
  await React.act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      browser.HTMLInputElement.prototype,
      'value',
    )?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await settle(0)
  })
}

async function waitFor(
  predicate: () => boolean,
  description: string,
  timeoutMs = 1500,
) {
  const deadline = Date.now() + timeoutMs
  while (!predicate() && Date.now() < deadline) {
    await settle(5)
  }
  assert.equal(predicate(), true, `Timed out waiting for ${description}`)
}

async function mountApp(props: TestHarnessProps = {}) {
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)
  const providers = (
    <AuthProvider>
      <CartProvider requestTimeoutMs={props.requestTimeoutMs}>
        <TestHarness
          captureLogout={props.captureLogout}
          includeCartPage={props.includeCartPage}
          includeCheckoutPage={props.includeCheckoutPage}
          includeAddressesPage={props.includeAddressesPage}
          includeOrdersPage={props.includeOrdersPage}
        />
      </CartProvider>
    </AuthProvider>
  )

  await React.act(async () => {
    root.render(
      props.strictMode
        ? <React.StrictMode>{providers}</React.StrictMode>
        : providers,
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

  return {
    container,
    unmount: async () => {
      await React.act(async () => root.unmount())
      container.remove()
    },
  }
}

test('Orders page loads the signed-in user history and displays available order details', async () => {
  const pendingOrders = deferred<Response>()
  let orderRequestPath = ''
  let orderRequestToken: string | null = null
  await writeStoredToken('orders-loading-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'orders-loading-user',
          name: 'Orders User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/orders/user/orders-loading-user') {
      orderRequestPath = url.pathname
      orderRequestToken = new Headers(init?.headers).get('token')
      return pendingOrders.promise
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeOrdersPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.orders-page .status-message[role="status"]') !== null,
        'Orders loading state',
      )
      pendingOrders.resolve(response({
        data: [{
          _id: 'orders-loading-order',
          createdAt: '2026-12-01T10:00:00.000Z',
          status: 'delivered',
          isPaid: true,
          paymentMethodType: 'cash',
          totalOrderPrice: 42,
          cartItems: [{
            count: 2,
            price: 21,
            product: {
              _id: 'orders-loading-product',
              title: 'Order product',
              imageCover: 'https://images.example.test/order-product.jpg',
            },
          }],
        }],
      }))
      await waitFor(
        () => app.container.textContent?.includes('Order product') === true,
        'order details',
      )
      assert.equal(orderRequestPath, '/api/v1/orders/user/orders-loading-user')
      assert.equal(orderRequestToken, 'orders-loading-token')
      assert.match(app.container.textContent ?? '', /orders-loading-order/)
      assert.match(app.container.textContent ?? '', /42 EGP/)
      assert.match(app.container.textContent ?? '', /delivered/)
      assert.match(app.container.textContent ?? '', /Paid/)
      assert.match(app.container.textContent ?? '', /cash/)
      assert.match(app.container.textContent ?? '', /2 items/)
    } finally {
      pendingOrders.resolve(response({ data: [] }))
      await app.unmount()
    }
  })
})

test('Orders page shows API errors, retries, and renders the empty state', async () => {
  let orderGetCount = 0
  await writeStoredToken('orders-retry-token')

  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'orders-retry-user',
          name: 'Orders Retry User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/orders/user/orders-retry-user') {
      orderGetCount += 1
      return orderGetCount === 1
        ? response({ message: 'Temporary failure' }, 503)
        : response({ data: [] })
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeOrdersPage: true })
    try {
      await waitFor(
        () => app.container.textContent?.includes('HTTP 503') === true,
        'Orders API error',
      )
      assert.equal(app.container.querySelectorAll('.order-card').length, 0)
      await click(app.container, '.orders-page__state button')
      await waitFor(
        () => app.container.textContent?.includes('No orders yet') === true,
        'empty Orders state after retry',
      )
      assert.equal(orderGetCount, 2)
    } finally {
      await app.unmount()
    }
  })
})

test('Orders page requests and displays only the currently authenticated user history', async () => {
  const secondUserOrders = deferred<Response>()
  const secondUserOrderStarted = deferred<void>()
  const requestedOrderPaths: string[] = []
  await writeStoredToken('orders-user-a-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'orders-user-a',
          name: 'Orders User A',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/auth/signin') {
      return signInResponse(2, 'orders-user-b', 'orders-user-b-token')
    }
    if (url.pathname.startsWith('/api/v1/orders/user/')) {
      requestedOrderPaths.push(url.pathname)
      assert.equal(method, 'GET')
      assert.equal(
        new Headers(init?.headers).get('token'),
        url.pathname.endsWith('orders-user-a')
          ? 'orders-user-a-token'
          : 'orders-user-b-token',
      )
      if (url.pathname === '/api/v1/orders/user/orders-user-a') {
        return response([{ _id: 'user-a-order' }])
      }
      if (url.pathname === '/api/v1/orders/user/orders-user-b') {
        secondUserOrderStarted.resolve()
        return secondUserOrders.promise
      }
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeOrdersPage: true })
    try {
      await waitFor(
        () => app.container.textContent?.includes('user-a-order') === true,
        'first user order',
      )

      await click(app.container, '[data-logout]')
      await waitFor(
        () => app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'first user logout',
      )
      await click(app.container, '[data-login]')
      await secondUserOrderStarted.promise
      assert.doesNotMatch(app.container.textContent ?? '', /user-a-order/)

      secondUserOrders.resolve(response([{ _id: 'user-b-order' }]))
      await waitFor(
        () => app.container.textContent?.includes('user-b-order') === true,
        'second user order',
      )
      assert.deepEqual(requestedOrderPaths, [
        '/api/v1/orders/user/orders-user-a',
        '/api/v1/orders/user/orders-user-b',
      ])
      assert.doesNotMatch(app.container.textContent ?? '', /user-a-order/)
    } finally {
      secondUserOrders.resolve(response([{ _id: 'user-b-order' }]))
      await app.unmount()
    }
  })
})

test('Addresses page shows loading and an empty-address state', async () => {
  const pendingAddresses = deferred<Response>()
  await writeStoredToken('addresses-empty-state-token')
  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'addresses-empty-state-user',
          name: 'Address User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses') {
      return pendingAddresses.promise
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeAddressesPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.status-message') !== null,
        'address loading state',
      )
      pendingAddresses.resolve(response({ data: [] }))
      await waitFor(
        () => app.container.textContent?.includes('No saved addresses') === true,
        'empty address state',
      )
    } finally {
      pendingAddresses.resolve(response({ data: [] }))
      await app.unmount()
    }
  })
})

test('Addresses page retries failed loads and logs out on an unauthorized response', async () => {
  let addressGetCount = 0
  await writeStoredToken('addresses-retry-token')
  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'addresses-retry-user',
          name: 'Address Retry User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses') {
      addressGetCount += 1
      return addressGetCount === 1
        ? response({ message: 'Temporary failure' }, 503)
        : response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeAddressesPage: true })
    try {
      await waitFor(
        () => app.container.textContent?.includes('HTTP 503') === true,
        'address API error',
      )
      await click(app.container, '[data-address-retry]')
      await waitFor(() => addressGetCount === 2, 'second address GET')
      await waitFor(
        () =>
          app.container.textContent?.includes('Mock delivery address') === true,
        'address retry success',
      )
      assert.equal(addressGetCount, 2)
    } finally {
      await app.unmount()
    }
  })

  await writeStoredToken('addresses-unauthorized-token')
  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'addresses-unauthorized-user',
          name: 'Unauthorized Address User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses') {
      return response({ message: 'Unauthorized' }, 401)
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeAddressesPage: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'unauthenticated',
        'logout after unauthorized address response',
      )
    } finally {
      await app.unmount()
    }
  })
})

test('Addresses page validates, adds, confirms deletion, and refreshes the list', async () => {
  let serverAddresses = [addressesResponse().data[0]]
  let addressGetCount = 0
  let addressPostCount = 0
  let addressDeleteCount = 0
  await writeStoredToken('addresses-mutations-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'addresses-mutations-user',
          name: 'Address Mutation User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      addressGetCount += 1
      return response(addressesResponse(serverAddresses))
    }
    if (url.pathname === '/api/v1/addresses' && method === 'POST') {
      addressPostCount += 1
      assert.equal(new Headers(init?.headers).get('token'), 'addresses-mutations-token')
      assert.deepEqual(JSON.parse(String(init?.body)), {
        name: 'Office',
        details: '4 Side Street',
        phone: '01012345678',
        city: 'Giza',
      })
      serverAddresses = [
        ...serverAddresses,
        {
          _id: 'office-address-id',
          name: 'Office',
          details: '4 Side Street',
          phone: '01012345678',
          city: 'Giza',
        },
      ]
      return response({ message: 'Address added' })
    }
    if (url.pathname === '/api/v1/addresses/mock-address-id' && method === 'DELETE') {
      addressDeleteCount += 1
      serverAddresses = serverAddresses.filter(
        (address) => address._id !== 'mock-address-id',
      )
      return response({ message: 'Address deleted' })
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeAddressesPage: true })
    try {
      await waitFor(
        () =>
          app.container.textContent?.includes('Mock delivery address') === true,
        'initial address list',
      )
      await click(app.container, '[data-address-add]')
      await submitForm(app.container, '.checkout-address-form')
      assert.equal(addressPostCount, 0)
      assert.match(
        app.container.textContent ?? '',
        /Complete all address fields/i,
      )

      const inputs = app.container.querySelectorAll<HTMLInputElement>(
        '.checkout-address-form input',
      )
      assert.equal(inputs.length, 4)
      await setInputValue(inputs[0], 'Office')
      await setInputValue(inputs[1], '4 Side Street')
      await setInputValue(inputs[2], '01012345678')
      await setInputValue(inputs[3], 'Giza')
      await submitForm(app.container, '.checkout-address-form')
      await waitFor(
        () => app.container.textContent?.includes('Address added.') === true &&
          app.container.textContent?.includes('Office') === true,
        'address submission and refreshed list',
      )
      assert.equal(addressPostCount, 1)
      assert.equal(addressGetCount, 2)

      await click(app.container, '[data-address-delete]')
      assert.equal(addressDeleteCount, 0)
      assert.match(app.container.textContent ?? '', /Delete this address\?/i)
      await click(app.container, '[data-address-delete-confirm]')
      await waitFor(
        () => app.container.textContent?.includes('Address deleted.') === true,
        'address deletion result',
      )
      assert.equal(addressDeleteCount, 1)
      assert.equal(addressGetCount, 3)
      assert.equal(serverAddresses.length, 1)
    } finally {
      await app.unmount()
    }
  })
})

test('Checkout uses the selected address in its Cash request', async () => {
  let orderBody: unknown
  await writeStoredToken('checkout-address-selection-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-address-selection-user',
          name: 'Checkout Address User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse([
        addressesResponse().data[0],
        {
          _id: 'office-address-id',
          name: 'Office',
          details: '4 Side Street',
          phone: '01012345678',
          city: 'Giza',
        },
      ]))
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse('checkout-address-product', 'Address item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderBody = JSON.parse(String(init?.body))
      return response({ message: 'Order accepted' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('.checkout-order-form') !== null &&
          app.container.querySelector(
            'input[name="shipping-address"][value="office-address-id"]',
          ) !== null,
        'Checkout address choices',
      )
      await click(
        app.container,
        'input[name="shipping-address"][value="office-address-id"]',
      )
      await submitCheckout(app.container)
      await waitFor(() => orderBody !== undefined, 'selected address order body')
      assert.deepEqual(orderBody, {
        shippingAddress: {
          details: '4 Side Street',
          phone: '01012345678',
          city: 'Giza',
        },
      })
    } finally {
      await app.unmount()
    }
  })
})

async function mountProviderRemountApp(requestTimeoutMs?: number) {
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)
  await React.act(async () => {
    root.render(
      <AuthProvider>
        <ProviderRemountHarness requestTimeoutMs={requestTimeoutMs} />
      </AuthProvider>,
    )
    await settle(0)
  })
  return {
    container,
    unmount: async () => {
      await React.act(async () => root.unmount())
      container.remove()
    },
  }
}

async function mountTwoCheckoutProviders() {
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)

  await React.act(async () => {
    root.render(
      <AuthProvider>
        <div>
          <CartProvider>
            <CheckoutPage />
          </CartProvider>
        </div>
        <div>
          <CartProvider>
            <CheckoutPage />
          </CartProvider>
        </div>
      </AuthProvider>,
    )
    await settle(0)
  })

  return {
    container,
    unmount: async () => {
      await React.act(async () => root.unmount())
      container.remove()
    },
  }
}

async function writeStoredToken(token: string, rememberMe = true) {
  const reservation = await authSessionStorage.reserveOperation(
    rememberMe ? 'localStorage' : 'sessionStorage',
  )
  const session = await authSessionStorage.writeSession(
    token,
    rememberMe,
    reservation.revision,
  )
  assert.ok(session)
  return session
}

function storedToken(storage: Storage): string | null {
  const raw = storage.getItem(AUTH_STORAGE_KEY)
  if (!raw) {
    return null
  }
  return (JSON.parse(raw) as { token: string | null }).token
}

function storedCashMarker(userId: string): { status: string } | null {
  const raw = browser.localStorage.getItem(
    `freshcart.cash-order-outcome.v1:${encodeURIComponent(userId)}`,
  )
  return raw ? JSON.parse(raw) as { status: string } : null
}

async function withMockFetch(
  mockFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  run: () => Promise<void>,
) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = mockFetch as typeof fetch
  try {
    await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

function signInResponse(
  count: number,
  userId = `mock-user-${count}`,
  token = 'same-mock-token',
) {
  return response({
    token,
    user: {
      _id: userId,
      name: `Mock User ${count}`,
      email: 'mock@example.test',
      role: 'user',
    },
  })
}

beforeEach(() => {
  browser.localStorage.clear()
  browser.sessionStorage.clear()
  browser.document.body.replaceChildren()
  lockQueues.clear()
  lockRequests.length = 0
})

after(() => {
  browser.close()
})

test('same-token relogin gets a new generation and stale 401 cannot log out the new user', async () => {
  const oldPost = deferred<Response>()
  const postStarted = deferred<void>()
  let signInCount = 0
  let cartGetCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postStarted.resolve()
      return oldPost.promise
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp()
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'user A cart load',
      )
      const generationA = Number(
        app.container.querySelector('[data-auth-generation]')?.textContent,
      )

      await click(app.container, '[data-add]')
      await postStarted.promise
      await waitFor(
        () =>
          app.container.querySelector('[data-cart-pending]')?.textContent ===
          'true',
        'user A pending state',
      )

      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'logout',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 2,
        'user B cart load',
      )

      const generationB = Number(
        app.container.querySelector('[data-auth-generation]')?.textContent,
      )
      assert.ok(generationB > generationA)
      assert.equal(
        app.container.querySelector('[data-auth-user]')?.textContent,
        'Mock User 2',
      )
      assert.equal(
        app.container.querySelector('[data-cart-pending]')?.textContent,
        'false',
      )

      await React.act(async () => {
        oldPost.resolve(response({ message: 'Unauthorized' }, 401))
        await settle(0)
      })
      await waitFor(
        () =>
          app.container.querySelector('[data-operation-result]')?.textContent ===
          'stale',
        'old mutation to be discarded',
      )
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(
        app.container.querySelector('[data-auth-user]')?.textContent,
        'Mock User 2',
      )
    } finally {
      await app.unmount()
    }
  })
})

test('a captured logout from an older same-token session cannot cancel a later session', async () => {
  let signInCount = 0
  let cartGetCount = 0
  const capturedLogouts: Array<() => void> = []

  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart') {
      cartGetCount += 1
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp({
      captureLogout: (logout) => capturedLogouts.push(logout),
    })
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'first same-token session',
      )
      const oldLogout = capturedLogouts[capturedLogouts.length - 1]

      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'first logout',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 2,
        'second same-token session',
      )

      oldLogout()
      await settle()
      assert.equal(storedToken(browser.localStorage), 'same-mock-token')
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(signInCount, 2)
    } finally {
      await app.unmount()
    }
  })
})

test('a stale cart 401 after Provider remount cannot clear or replace the new session', async () => {
  const oldPost = deferred<Response>()
  const postStarted = deferred<void>()
  let signInCount = 0
  let cartGetCount = 0
  let postCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    const requestToken = new Headers(init?.headers).get('token')
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return response({
        token: 'provider-a-token',
        user: {
          name: 'Provider A',
          email: 'a@example.test',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'provider-b-id',
          name: 'Provider B',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      assert.equal(requestToken, 'provider-a-token')
      postCount += 1
      postStarted.resolve()
      return oldPost.promise
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(
        requestToken === 'provider-b-token'
          ? cartResponse('provider-b-product', 'Provider B cart')
          : cartResponse(),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let oldApp: Awaited<ReturnType<typeof mountApp>> | undefined
    let newApp: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      oldApp = await mountApp()
      await click(oldApp.container, '[data-login]')
      await waitFor(
        () =>
          oldApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'Provider A session and cart',
      )
      await click(oldApp.container, '[data-add]')
      await postStarted.promise
      assert.equal(postCount, 1)

      await oldApp.unmount()
      oldApp = undefined
      await writeStoredToken('provider-b-token')

      newApp = await mountApp()
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-auth-user]')?.textContent ===
            'Provider B' &&
          newApp.container.querySelector('[data-cart-item]')?.textContent ===
            'Provider B cart',
        'Provider B session and cart',
      )

      await React.act(async () => {
        oldPost.resolve(response({ message: 'Unauthorized' }, 401))
        await settle(0)
      })
      assert.equal(
        storedToken(browser.localStorage),
        'provider-b-token',
      )
      assert.equal(
        newApp.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(
        newApp.container.querySelector('[data-auth-user]')?.textContent,
        'Provider B',
      )
      assert.equal(
        newApp.container.querySelector('[data-cart-item]')?.textContent,
        'Provider B cart',
      )
      assert.equal(signInCount, 1)
      assert.equal(cartGetCount, 2)
      assert.equal(postCount, 1)
    } finally {
      oldPost.resolve(response({ message: 'Late response' }))
      if (newApp) {
        await newApp.unmount()
      }
      if (oldApp) {
        await oldApp.unmount()
      }
    }
  })
})

test('a captured logout from an old Provider cannot clear a newer token', async () => {
  let signInCount = 0
  let oldLogout: (() => void) | undefined
  let newApp: Awaited<ReturnType<typeof mountApp>> | undefined

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'provider-b-id',
          name: 'Provider B',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('provider-b-product', 'Provider B cart'))
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let oldApp: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      oldApp = await mountApp({
        captureLogout: (logout) => {
          oldLogout = logout
        },
      })
      await click(oldApp.container, '[data-login]')
      await waitFor(
        () =>
          oldApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          oldLogout !== undefined,
        'Provider A login and logout callback',
      )
      await oldApp.unmount()
      oldApp = undefined
      await writeStoredToken('provider-b-token')

      newApp = await mountApp()
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-auth-user]')?.textContent ===
            'Provider B' &&
          newApp.container.querySelector('[data-cart-item]')?.textContent ===
            'Provider B cart',
        'Provider B session',
      )

      assert.ok(oldLogout)
      oldLogout()
      assert.equal(
        storedToken(browser.localStorage),
        'provider-b-token',
      )
      assert.equal(
        newApp.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(
        newApp.container.querySelector('[data-auth-user]')?.textContent,
        'Provider B',
      )
      assert.equal(signInCount, 1)
    } finally {
      if (newApp) {
        await newApp.unmount()
      }
      if (oldApp) {
        await oldApp.unmount()
      }
    }
  })
})

test('current Provider logout clears its token and resets auth state', async () => {
  let signInCount = 0
  let cartGetCount = 0

  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart') {
      cartGetCount += 1
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    const app = await mountApp()
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'current Provider login',
      )
      assert.equal(
        storedToken(browser.localStorage),
        'same-mock-token',
      )

      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'current Provider logout',
      )
      assert.equal(storedToken(browser.localStorage), null)
      assert.equal(browser.sessionStorage.getItem(AUTH_STORAGE_KEY), null)
      assert.equal(signInCount, 1)
    } finally {
      await app.unmount()
    }
  })

  test('logout invalidates a pending login before its response can create a session', async () => {
    const pendingSignIn = deferred<Response>()
    const signInStarted = deferred<void>()

    await withMockFetch(async (input) => {
      const url = new URL(input.toString())
      if (url.pathname === '/api/v1/auth/signin') {
        signInStarted.resolve()
        return pendingSignIn.promise
      }
      if (url.pathname === '/api/v2/cart') {
        throw new Error('Cart API must not be called without a session')
      }
      throw new Error(`Unexpected mocked request: ${url.pathname}`)
    }, async () => {
      const app = await mountApp()
      try {
        await click(app.container, '[data-login]')
        await signInStarted.promise
        const loginRevision = browser.localStorage.getItem(
          AUTH_OPERATION_REVISION_KEY,
        )

        await click(app.container, '[data-logout]')
        await waitFor(
          () =>
            app.container.querySelector('[data-auth-status]')?.textContent ===
            'unauthenticated',
          'logout invalidation',
        )
        assert.notEqual(
          browser.localStorage.getItem(AUTH_OPERATION_REVISION_KEY),
          loginRevision,
        )

        await React.act(async () => {
          pendingSignIn.resolve(signInResponse(99))
          await settle(0)
        })
        await settle()

        assert.equal(storedToken(browser.localStorage), null)
        assert.equal(
          app.container.querySelector('[data-auth-status]')?.textContent,
          'unauthenticated',
        )
        assert.equal(
          app.container.querySelector('[data-auth-user]')?.textContent,
          '',
        )
      } finally {
        pendingSignIn.resolve(signInResponse(99))
        await app.unmount()
      }
    })
  })
})

test('logout surfaces synchronous storage and lock failures without claiming success', async () => {
  const failureModes = [
    'localStorage',
    'sessionStorage',
    'locks-getter',
    'request-throw',
    'request-reject',
  ] as const

  await withMockFetch(async (input) => {
    const url = new URL(input.toString())
    if (url.pathname === '/api/v1/auth/signin') {
      return signInResponse(1)
    }
    if (url.pathname === '/api/v2/cart') {
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${url.pathname}`)
  }, async () => {
    for (const failureMode of failureModes) {
      browser.localStorage.clear()
      browser.sessionStorage.clear()
      let logoutHandler: (() => void) | undefined
      const localStorage = browser.localStorage
      const localStorageDescriptor =
        Object.getOwnPropertyDescriptor(browser, 'localStorage')
      const sessionStorageDescriptor =
        Object.getOwnPropertyDescriptor(browser, 'sessionStorage')
      const locksDescriptor =
        Object.getOwnPropertyDescriptor(browser.navigator, 'locks')

      const app = await mountApp({
        captureLogout: (logout) => {
          logoutHandler = logout
        },
      })
      try {
        await click(app.container, '[data-login]')
        await waitFor(
          () =>
            app.container.querySelector('[data-auth-status]')?.textContent ===
              'authenticated' &&
            logoutHandler !== undefined,
          'authenticated provider before storage failure',
        )

        if (failureMode === 'localStorage') {
          Object.defineProperty(browser, 'localStorage', {
            configurable: true,
            get() {
              throw new Error('Mock localStorage getter failure')
            },
          })
        } else if (failureMode === 'sessionStorage') {
          Object.defineProperty(browser, 'sessionStorage', {
            configurable: true,
            get() {
              throw new Error('Mock sessionStorage getter failure')
            },
          })
        } else if (failureMode === 'locks-getter') {
          Object.defineProperty(browser.navigator, 'locks', {
            configurable: true,
            get() {
              throw new Error('Mock locks getter failure')
            },
          })
        } else {
          Object.defineProperty(browser.navigator, 'locks', {
            configurable: true,
            value: {
              request() {
                if (failureMode === 'request-throw') {
                  throw new Error('Mock synchronous lock request failure')
                }
                return Promise.reject(new Error('Mock lock request rejection'))
              },
            },
          })
        }

        await React.act(async () => {
          assert.doesNotThrow(() => logoutHandler?.())
          await settle()
        })
        await waitFor(
          () =>
            app.container.querySelector('[data-auth-status]')?.textContent ===
            'error',
          `logout error state for ${failureMode}`,
        )
        assert.equal(storedToken(localStorage), 'same-mock-token')
        assert.notEqual(
          app.container.querySelector('[data-auth-status]')?.textContent,
          'unauthenticated',
        )
      } finally {
        if (localStorageDescriptor) {
          Object.defineProperty(browser, 'localStorage', localStorageDescriptor)
        } else {
          Reflect.deleteProperty(browser, 'localStorage')
        }
        if (sessionStorageDescriptor) {
          Object.defineProperty(browser, 'sessionStorage', sessionStorageDescriptor)
        } else {
          Reflect.deleteProperty(browser, 'sessionStorage')
        }
        if (locksDescriptor) {
          Object.defineProperty(browser.navigator, 'locks', locksDescriptor)
        } else {
          Reflect.deleteProperty(browser.navigator, 'locks')
        }
        await app.unmount()
      }
    }
  })
})

test('Strict Mode preserves session integrity and does not duplicate cart mutations', async () => {
  const oldPost = deferred<Response>()
  const postStarted = deferred<void>()
  let verifyCount = 0
  let signInCount = 0
  let cartGetCount = 0
  let postCount = 0

  await writeStoredToken('same-mock-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      verifyCount += 1
      return response({
        decoded: {
          id: 'strict-mode-user',
          name: 'Strict Mode User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postCount += 1
      postStarted.resolve()
      return oldPost.promise
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse())
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ strictMode: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'Strict Mode session and initial cart',
      )
      assert.equal(verifyCount, 1)
      const firstGeneration = Number(
        app.container.querySelector('[data-auth-generation]')?.textContent,
      )

      await click(app.container, '[data-add]')
      await postStarted.promise
      assert.equal(postCount, 1)
      assert.equal(
        app.container.querySelector('[data-cart-pending]')?.textContent,
        'true',
      )

      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'Strict Mode logout',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 2,
        'Strict Mode relogin cart',
      )
      assert.ok(
        Number(
          app.container.querySelector('[data-auth-generation]')?.textContent,
        ) > firstGeneration,
      )
      assert.equal(
        app.container.querySelector('[data-cart-pending]')?.textContent,
        'false',
      )
      assert.equal(postCount, 1)

      await React.act(async () => {
        oldPost.resolve(response({ message: 'Unauthorized' }, 401))
        await settle(0)
      })
      await waitFor(
        () =>
          app.container.querySelector('[data-operation-result]')?.textContent ===
          'stale',
        'Strict Mode stale 401 result',
      )
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(
        app.container.querySelector('[data-auth-user]')?.textContent,
        'Mock User 1',
      )
      assert.equal(postCount, 1)
      assert.equal(cartGetCount, 2)
    } finally {
      await app.unmount()
    }
  })
})

test('in-flight cart GETs are isolated across Provider remounts', async () => {
  const oldCartResponse = deferred<Response>()
  let cartGetCount = 0

  await writeStoredToken('same-mock-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    const requestToken = new Headers(init?.headers).get('token')
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'remounted-user',
          name: 'Remounted User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (requestToken === 'same-mock-token') {
        return oldCartResponse.promise
      }
      if (requestToken === 'new-mock-token') {
        return response(cartResponse('new-provider-product', 'New provider cart'))
      }
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let firstApp: Awaited<ReturnType<typeof mountApp>> | undefined
    let secondApp: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      firstApp = await mountApp()
      await waitFor(
        () =>
          cartGetCount === 1 &&
          firstApp?.container.querySelector('[data-auth-status]')?.textContent
            === 'authenticated',
        'old Provider cart GET',
      )
      const oldGeneration = Number(
        firstApp.container.querySelector('[data-auth-generation]')?.textContent,
      )
      await firstApp.unmount()
      firstApp = undefined

      await writeStoredToken('new-mock-token')
      secondApp = await mountApp()
      await waitFor(
        () =>
          cartGetCount === 2 &&
          secondApp?.container.querySelector('[data-cart-item]')?.textContent ===
            'New provider cart',
        'new Provider cart GET and snapshot',
      )
      assert.equal(
        Number(
          secondApp.container.querySelector('[data-auth-generation]')?.textContent,
        ),
        oldGeneration,
      )

      await React.act(async () => {
        oldCartResponse.resolve(
          response(cartResponse('old-provider-product', 'Old provider cart')),
        )
        await settle(0)
      })
      assert.equal(
        secondApp.container.querySelector('[data-cart-item]')?.textContent,
        'New provider cart',
      )
      assert.equal(cartGetCount, 2)
    } finally {
      oldCartResponse.resolve(response(cartResponse()))
      if (secondApp) {
        await secondApp.unmount()
      }
      if (firstApp) {
        await firstApp.unmount()
      }
    }
  })
})

test('a pending mutation lock survives Provider remount for the same token', async () => {
  const pendingPost = deferred<Response>()
  const postStarted = deferred<void>()
  let postCount = 0
  let cartGetCount = 0
  let oldApp: Awaited<ReturnType<typeof mountApp>> | undefined
  let newApp: Awaited<ReturnType<typeof mountApp>> | undefined

  await writeStoredToken('shared-remount-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'shared-remount-user',
          name: 'Shared Remount User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postCount += 1
      if (postCount === 1) {
        postStarted.resolve()
        return pendingPost.promise
      }
      return response({ message: 'Added' })
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(
        cartResponse('shared-remount-product', `Remount cart ${cartGetCount}`),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    try {
      oldApp = await mountApp()
      await waitFor(
        () =>
          oldApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'Provider A session and cart',
      )
      await click(oldApp.container, '[data-add]')
      await postStarted.promise
      assert.equal(
        oldApp.container.querySelector('[data-cart-pending]')?.textContent,
        'true',
      )

      await oldApp.unmount()
      oldApp = undefined
      newApp = await mountApp()
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 2,
        'Provider B restores the same token and cart',
      )
      assert.equal(
        newApp.container.querySelector('[data-cart-pending]')?.textContent,
        'false',
      )

      await click(newApp.container, '[data-add]')
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-operation-result]')?.textContent
          === 'blocked',
        'Provider B fail-fast while Provider A mutation is pending',
      )
      assert.equal(postCount, 1)

      await React.act(async () => {
        pendingPost.resolve(response({ message: 'Added late' }))
        await settle(0)
      })
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'true',
        'shared stale-write reconciliation state',
      )
      assert.equal(
        newApp.container.querySelector('[data-cart-item]')?.textContent,
        'Remount cart 2',
      )

      await click(newApp.container, '[data-add]')
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-operation-result]')?.textContent
          === 'blocked',
        'write remains blocked until reconciliation',
      )
      assert.equal(postCount, 1)

      await click(newApp.container, '[data-refresh]')
      await waitFor(
        () =>
          cartGetCount === 3 &&
          newApp?.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'false',
        'successful GET reconciliation releases the write gate',
      )
      await click(newApp.container, '[data-add]')
      await waitFor(
        () =>
          postCount === 2 &&
          newApp?.container.querySelector('[data-operation-result]')
            ?.textContent === 'success',
        'new mutation after reconciliation',
      )
      assert.equal(
        newApp.container.querySelector('[data-cart-item]')?.textContent,
        'Remount cart 4',
      )
    } finally {
      pendingPost.resolve(response({ message: 'Late response' }))
      if (newApp) {
        await newApp.unmount()
      }
      if (oldApp) {
        await oldApp.unmount()
      }
    }
  })
})

test('uncertain mutation state survives remount until a successful GET', async () => {
  const pendingPost = deferred<Response>()
  const postStarted = deferred<void>()
  let postCount = 0
  let cartGetCount = 0
  let newApp: Awaited<ReturnType<typeof mountApp>> | undefined

  await writeStoredToken('uncertain-remount-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'uncertain-remount-user',
          name: 'Uncertain Remount User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postCount += 1
      if (postCount === 1) {
        postStarted.resolve()
        return pendingPost.promise
      }
      return response({ message: 'Added' })
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (cartGetCount === 2 || cartGetCount === 3 || cartGetCount === 4) {
        return response({ message: 'Retry later' }, 503)
      }
      return response(
        cartResponse('uncertain-remount-product', 'Reconciled remount cart'),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let oldApp: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      oldApp = await mountApp({ requestTimeoutMs: 20 })
      await waitFor(
        () =>
          oldApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 1,
        'Provider A session and initial GET',
      )
      await click(oldApp.container, '[data-add]')
      await postStarted.promise
      await waitFor(
        () =>
          oldApp?.container.querySelector('[data-operation-result]')
            ?.textContent === 'uncertain' &&
          oldApp.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'true',
        'timeout and failed reconciliation mark shared uncertainty',
      )

      await oldApp.unmount()
      oldApp = undefined
      newApp = await mountApp({ requestTimeoutMs: 20 })
      await waitFor(
        () =>
          newApp?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount === 3 &&
          newApp.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'true',
        'Provider B retains uncertainty after failed initial GET',
      )
      assert.equal(
        newApp.container.querySelector('[data-cart-pending]')?.textContent,
        'false',
      )

      await click(newApp.container, '[data-add]')
      await settle()
      assert.equal(postCount, 1)
      assert.equal(
        newApp.container.querySelector('[data-cart-reconciliation]')
          ?.textContent,
        'true',
      )

      await click(newApp.container, '[data-refresh]')
      await waitFor(
        () =>
          cartGetCount === 4 &&
          newApp?.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'true',
        'failed retry preserves uncertainty',
      )
      assert.equal(postCount, 1)

      await click(newApp.container, '[data-refresh]')
      await waitFor(
        () =>
          cartGetCount === 5 &&
          newApp?.container.querySelector('[data-cart-reconciliation]')
            ?.textContent === 'false' &&
          newApp.container.querySelector('[data-cart-item]')?.textContent ===
            'Reconciled remount cart',
        'successful retry clears uncertainty',
      )
      await click(newApp.container, '[data-add]')
      await waitFor(
        () =>
          postCount === 2 &&
          newApp?.container.querySelector('[data-operation-result]')
            ?.textContent === 'success',
        'mutation permitted after successful reconciliation',
      )
    } finally {
      pendingPost.resolve(response({ message: 'Late response' }))
      if (newApp) {
        await newApp.unmount()
      }
      if (oldApp) {
        await oldApp.unmount()
      }
    }
  })
})

test('failed and successful GET cache entries are cleaned for later requests', async () => {
  let signInCount = 0
  let cartGetCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (cartGetCount === 1) {
        throw new Error('Mock cart GET failure')
      }
      return response(
        cartResponse('mock-product-id', `Retry cart item ${cartGetCount}`),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCartPage: true })
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          cartGetCount === 1 &&
          app.container.querySelector('[data-cart-error]')?.textContent !== '',
        'failed initial GET',
      )

      await click(app.container, '.cart-page__state button')
      await waitFor(
        () =>
          cartGetCount === 2 &&
          app.container.querySelector('[data-cart-item]')?.textContent ===
            'Retry cart item 2',
        'retry after failed GET',
      )

      await click(app.container, '[data-refresh]')
      await waitFor(
        () =>
          cartGetCount === 3 &&
          app.container.querySelector('[data-cart-item]')?.textContent ===
            'Retry cart item 3',
        'refresh after successful GET',
      )
      assert.equal(signInCount, 1)
      assert.equal(cartGetCount, 3)
    } finally {
      await app.unmount()
    }
  })
})

test('a successful stale mutation cannot replace the current session cart', async () => {
  const oldPost = deferred<Response>()
  const postStarted = deferred<void>()
  let signInCount = 0
  let cartGetCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postStarted.resolve()
      return oldPost.promise
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(
        cartGetCount === 1
          ? cartResponse()
          : cartResponse('user-b-product', 'User B cart item'),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp()
    try {
      await click(app.container, '[data-login]')
      await waitFor(() => cartGetCount === 1, 'user A cart load')
      await click(app.container, '[data-add]')
      await postStarted.promise
      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'logout',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          app.container.querySelector('[data-cart-item]')?.textContent ===
            'User B cart item',
        'user B cart snapshot',
      )

      await React.act(async () => {
        oldPost.resolve(response({ message: 'Added' }))
        await settle(0)
      })
      await waitFor(
        () =>
          app.container.querySelector('[data-cart-reconciliation]')?.textContent
          === 'true',
        'stale write reconciliation warning',
      )
      assert.equal(cartGetCount, 2)
      assert.equal(
        app.container.querySelector('[data-cart-item]')?.textContent,
        'User B cart item',
      )
    } finally {
      await app.unmount()
    }
  })
})

test('empty confirmed cart keeps its empty state while showing and retrying sync failure', async () => {
  let signInCount = 0
  let cartGetCount = 0
  let postCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postCount += 1
      return response({ message: 'Added' })
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (cartGetCount === 2) {
        throw new Error('Mock synchronization network error')
      }
      return response(
        cartGetCount === 1
          ? cartResponse()
          : cartResponse('mock-product-id', 'Refreshed cart item'),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCartPage: true })
    try {
      await click(app.container, '[data-login]')
      await waitFor(() => cartGetCount === 1, 'initial empty cart')
      await click(app.container, '[data-add]')
      await waitFor(
        () =>
          app.container.querySelector('[data-operation-result]')?.textContent ===
          'success',
        'confirmed add result',
      )

      assert.ok(app.container.querySelector('.cart-empty'))
      assert.ok(app.container.querySelector('.cart-page__sync-warning'))
      assert.equal(
        app.container.querySelector('.cart-page__sync-warning button')?.textContent,
        'Retry synchronization',
      )
      assert.equal(postCount, 1)

      await click(
        app.container,
        '.cart-page__sync-warning button',
      )
      await waitFor(
        () =>
          app.container.querySelector('[data-cart-item]')?.textContent ===
          'Refreshed cart item',
        'successful GET retry',
      )
      assert.equal(postCount, 1)
      assert.equal(cartGetCount, 3)
    } finally {
      await app.unmount()
    }
  })
})

test('timed-out write is not replayed and blocks writes until GET reconciliation succeeds', async () => {
  const timedOutPost = deferred<Response>()
  const postStarted = deferred<void>()
  let signInCount = 0
  let cartGetCount = 0
  let postCount = 0
  let writeSignal: AbortSignal | undefined

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      postCount += 1
      writeSignal = init?.signal ?? undefined
      postStarted.resolve()
      return timedOutPost.promise
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (cartGetCount === 2) {
        return response({ message: 'Retry later' }, 503)
      }
      return response(
        cartGetCount === 1
          ? cartResponse()
          : cartResponse('mock-product-id', 'Reconciled product'),
      )
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({
      includeCartPage: true,
      requestTimeoutMs: 20,
    })
    try {
      await click(app.container, '[data-login]')
      await waitFor(() => cartGetCount === 1, 'initial cart load')
      await click(app.container, '[data-add]')
      await postStarted.promise
      await waitFor(
        () =>
          app.container.querySelector('[data-operation-result]')?.textContent
          === 'uncertain',
        'timed-out write result',
      )

      assert.equal(postCount, 1)
      assert.equal(writeSignal?.aborted, true)
      assert.equal(
        app.container.querySelector('[data-cart-pending]')?.textContent,
        'false',
      )
      assert.equal(
        app.container.querySelector('[data-cart-reconciliation]')?.textContent,
        'true',
      )
      assert.ok(app.container.querySelector('.cart-page__sync-warning'))

      await click(app.container, '.cart-page__sync-warning button')
      await waitFor(
        () =>
          app.container.querySelector('[data-cart-item]')?.textContent ===
          'Reconciled product',
        'reconciliation GET',
      )
      assert.equal(
        app.container.querySelector('[data-cart-reconciliation]')?.textContent,
        'false',
      )
      assert.equal(postCount, 1)
      assert.equal(cartGetCount, 3)

      await React.act(async () => {
        timedOutPost.resolve(response({ message: 'Late write response' }))
        await settle(0)
      })
      assert.equal(
        app.container.querySelector('[data-cart-item]')?.textContent,
        'Reconciled product',
      )
      assert.equal(
        app.container.querySelector('[data-cart-reconciliation]')?.textContent,
        'false',
      )
      assert.equal(
        app.container.querySelector('[data-operation-result]')?.textContent,
        'uncertain',
      )
      assert.equal(postCount, 1)
      assert.equal(cartGetCount, 3)
    } finally {
      timedOutPost.resolve(response({ message: 'Late write response' }))
      await app.unmount()
    }
  })
})

test('checkout readiness guard rejects every incomplete or unsafe cart state', () => {
  const items = parseCartResponse(
    cartResponse('checkout-readiness-product', 'Checkout readiness item'),
  ).items
  const baseCart: CheckoutReadinessCart = {
    loading: false,
    error: null,
    syncError: null,
    cartId: 'mock-cart-id',
    items,
    mutationPending: false,
    reconciliationRequired: false,
  }
  const selectedAddress = {
    _id: 'mock-address-id',
    name: 'Home',
    details: 'Mock delivery address',
    phone: '01000000000',
    city: 'Cairo',
  }
  const getError = (
    cartOverrides: Partial<CheckoutReadinessCart> = {},
    overrides: {
      isAuthenticated?: boolean
      hasToken?: boolean
      hasStableUserIdentity?: boolean
      isSessionCurrent?: boolean
      address?: typeof selectedAddress | null
    } = {},
  ) =>
    getCheckoutReadinessError({
      isAuthenticated: overrides.isAuthenticated ?? true,
      hasToken: overrides.hasToken ?? true,
      hasStableUserIdentity: overrides.hasStableUserIdentity ?? true,
      isSessionCurrent: overrides.isSessionCurrent ?? true,
      cart: { ...baseCart, ...cartOverrides },
      selectedAddress: overrides.address === undefined
        ? selectedAddress
        : overrides.address,
    })

  assert.equal(getError(), null)
  assert.match(getError({ loading: true }) ?? '', /still loading/)
  assert.match(getError({ error: 'unavailable' }) ?? '', /could not be loaded/)
  assert.match(
    getError({ syncError: 'Cart synchronization failed' }) ?? '',
    /could not be synchronized/i,
  )
  assert.match(getError({ mutationPending: true }) ?? '', /cart update/)
  assert.match(getError({ reconciliationRequired: true }) ?? '', /reconciliation/)
  assert.match(getError({ items: [] }) ?? '', /valid items/)
  assert.match(
    getError({
      items: items.map((item) => ({ ...item, price: Number.NaN })),
    }) ?? '',
    /valid items/,
  )
  assert.match(getError({ cartId: null }) ?? '', /cart ID/)
  assert.match(getError({}, { address: null }) ?? '', /shipping address/)
  assert.match(getError({}, { hasToken: false }) ?? '', /sign-in session/)
  assert.match(
    getError({}, { hasStableUserIdentity: false }) ?? '',
    /verified account ID is unavailable/i,
  )
  assert.match(getError({}, { isAuthenticated: false }) ?? '', /sign-in session/)
  assert.match(getError({}, { isSessionCurrent: false }) ?? '', /sign-in session/)
})

test('CheckoutPage blocks submission from its handler when Cart has an error', async () => {
  let orderPostCount = 0
  await writeStoredToken('checkout-readiness-error-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-readiness-user',
          name: 'Checkout Readiness User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response({ message: 'Cart unavailable' }, 503)
    }
    if (url.pathname.startsWith('/api/v1/orders/') && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Unexpected order' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('.checkout-order-form') !== null &&
          app.container.querySelector('[data-cart-error]')?.textContent !== '',
        'Checkout form with a failed cart load',
      )

      await submitCheckout(app.container)
      assert.match(
        app.container.querySelector(
          '.checkout-order-form .checkout-feedback--error',
        )?.textContent ?? '',
        /cart could not be loaded/i,
      )
      assert.equal(orderPostCount, 0)
    } finally {
      await app.unmount()
    }
  })
})

test('Checkout fails closed when the verified AuthUser has no stable ID', async () => {
  let orderPostCount = 0
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      return response({
        token: 'cash-missing-user-id-token',
        user: {
          name: 'No ID User',
          email: 'no-id@example.test',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('cash-missing-id-product', 'No ID item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Unexpected order' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          app.container.querySelector('.checkout-order-form') !== null,
        'authenticated user with no stable ID',
      )
      assert.equal(
        app.container.querySelector('[data-auth-user-id]')?.textContent,
        '',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 0)
      assert.match(
        app.container.textContent ?? '',
        /verified account ID is unavailable/i,
      )
    } finally {
      await app.unmount()
    }
  })
})

test('a pending Cart mutation prevents the integrated Checkout handler from posting', async () => {
  const pendingCartMutation = deferred<Response>()
  const cartMutationStarted = deferred<void>()
  let orderPostCount = 0
  let cartMutationPostCount = 0
  let cartGetCount = 0
  await writeStoredToken('checkout-cart-mutation-first-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-cart-mutation-first-user',
          name: 'Cart Mutation User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-mutation-product', 'Mutation item'))
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      cartMutationPostCount += 1
      cartMutationStarted.resolve()
      return pendingCartMutation.promise
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Unexpected order' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('.checkout-order-form') !== null &&
          app.container.querySelector('[data-cart-item]')?.textContent ===
            'Mutation item',
        'Checkout and Cart ready',
      )
      await click(app.container, '[data-add]')
      await cartMutationStarted.promise
      await submitCheckout(app.container)
      assert.equal(cartMutationPostCount, 1)
      assert.equal(orderPostCount, 0)
      assert.match(app.container.textContent ?? '', /cart update is still in progress/i)

      pendingCartMutation.resolve(response({ message: 'Added' }))
      await waitFor(
        () => cartGetCount === 2,
        'Cart mutation reconciliation',
      )
      assert.equal(orderPostCount, 0)
    } finally {
      pendingCartMutation.resolve(response({ message: 'Late mutation response' }))
      await app.unmount()
    }
  })
})

test('a pending Checkout reservation prevents the integrated Cart mutation', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let orderPostCount = 0
  let cartMutationPostCount = 0
  await writeStoredToken('checkout-cart-mutation-second-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-cart-mutation-second-user',
          name: 'Checkout Reservation User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('checkout-reservation-product', 'Reservation item'))
    }
    if (url.pathname === '/api/v2/cart' && method === 'POST') {
      cartMutationPostCount += 1
      return response({ message: 'Unexpected Cart mutation' })
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      orderStarted.resolve()
      return pendingOrder.promise
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before Cash POST',
      )
      await submitCheckout(app.container)
      await orderStarted.promise
      await click(app.container, '[data-add]')
      await waitFor(
        () => app.container.querySelector('[data-operation-result]')?.textContent ===
          'blocked',
        'Cart mutation blocked by Checkout reservation',
      )
      assert.equal(orderPostCount, 1)
      assert.equal(cartMutationPostCount, 0)

      pendingOrder.resolve(response({ message: 'Order accepted' }))
      await waitFor(
        () => app.container.querySelector('.checkout-feedback--success') !== null,
        'Cash HTTP success',
      )
    } finally {
      pendingOrder.resolve(response({ message: 'Late order response' }))
      await app.unmount()
    }
  })
})

test('Online payment is rejected by the handler without creating a Checkout Session', async () => {
  let orderPostCount = 0
  let checkoutSessionPostCount = 0
  await writeStoredToken('checkout-online-disabled-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-online-disabled-user',
          name: 'Online Disabled User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('checkout-online-product', 'Online item'))
    }
    if (
      url.pathname.startsWith('/api/v1/orders/checkout-session/') &&
      method === 'POST'
    ) {
      checkoutSessionPostCount += 1
      return response({ message: 'Unexpected Checkout Session' })
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Unexpected Cash order' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before Online selection',
      )
      await click(app.container, 'input[value="online"]')
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 0)
      assert.equal(checkoutSessionPostCount, 0)
      assert.match(
        app.container.textContent ?? '',
        /Online checkout is unavailable/i,
      )
    } finally {
      await app.unmount()
    }
  })
})

test('same-cycle submits and separate Checkout providers cannot duplicate an order', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let orderPostCount = 0
  let cartGetCount = 0
  let addressGetCount = 0

  await writeStoredToken('checkout-shared-reservation-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-shared-user',
          name: 'Checkout Shared User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      addressGetCount += 1
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-shared-product', 'Shared item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      orderStarted.resolve()
      return pendingOrder.promise
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountTwoCheckoutProviders()
    try {
      await waitFor(
        () =>
          app.container.querySelectorAll('.checkout-order-form').length === 2 &&
          cartGetCount === 2 &&
          addressGetCount === 2,
        'both Checkout providers ready',
      )
      const forms = app.container.querySelectorAll('.checkout-order-form')
      await React.act(async () => {
        forms[0].dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        forms[0].dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await orderStarted.promise
        forms[1].dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        await settle(0)
      })

      assert.equal(orderPostCount, 1)
      assert.match(
        app.container.textContent ?? '',
        /A cart update or another checkout is already in progress/i,
      )

      await React.act(async () => {
        pendingOrder.resolve(response({ message: 'Cash order accepted' }))
        await settle(0)
      })
      await waitFor(
        () =>
          app.container.querySelector('.checkout-feedback--success') !== null,
        'successful response for the single order request',
      )
      assert.equal(orderPostCount, 1)
    } finally {
      pendingOrder.resolve(response({ message: 'Late checkout response' }))
      await app.unmount()
    }
  })
})

test('a React CartProvider remount cannot release an in-flight Cash reservation', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let orderPostCount = 0
  let cartGetCount = 0
  await writeStoredToken('checkout-provider-remount-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-provider-remount-user',
          name: 'Provider Remount User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-provider-remount-product', 'Remount item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      orderStarted.resolve()
      return pendingOrder.promise
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountProviderRemountApp()
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before Provider unmount',
      )
      await submitCheckout(app.container)
      await orderStarted.promise
      await click(app.container, '[data-toggle-cart-provider]')
      await click(app.container, '[data-toggle-cart-provider]')
      await waitFor(
        () =>
          app.container.querySelector('.checkout-order-form') !== null &&
          cartGetCount >= 2,
        'CartProvider and Checkout remounted',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
      assert.match(
        app.container.textContent ?? '',
        /previous Cash Order attempt is still pending/i,
      )

      pendingOrder.resolve(response({ message: 'Order accepted' }))
      await waitFor(
        () => app.container.textContent?.includes(
          'received a successful HTTP response',
        ) === true,
        'HTTP success retained across Provider remount',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
    } finally {
      pendingOrder.resolve(response({ message: 'Late order response' }))
      await app.unmount()
    }
  })
})

test('a persisted Cash marker from another runtime blocks Checkout before POST', async () => {
  const userId = 'cash-reload-persistent-user'
  const seeder = createCashOrderOutcomeRegistry()
  const seeded = await seeder.reserveCashOrder(userId, 'diagnostic-snapshot')
  assert.equal(seeded.status, 'reserved')
  let orderPostCount = 0
  await writeStoredToken('cash-reload-persistent-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: { id: userId, name: 'Persistent User', role: 'user' },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('cash-reload-product', 'Reload item'))
    }
    if (url.pathname.startsWith('/api/v1/orders/') && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Unexpected duplicate order' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () =>
          app.container.querySelector('.checkout-order-form') !== null &&
          app.container.textContent?.includes(
            'previous Cash Order attempt is still pending',
          ) === true,
        'persisted Cash marker loaded by new runtime',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 0)
    } finally {
      await app.unmount()
    }
  })
})

test('Cash storage and Web Lock failures prevent Checkout POSTs', async () => {
  const failureModes = [
    'localStorage getter',
    'localStorage write',
    'Web Locks unavailable',
    'Web Lock rejected',
  ] as const

  for (const [index, failureMode] of failureModes.entries()) {
    const userId = `cash-lock-failure-user-${index}`
    let orderPostCount = 0
    await writeStoredToken(`cash-lock-failure-token-${index}`)

    await withMockFetch(async (input, init) => {
      const url = new URL(input.toString())
      const method = init?.method ?? 'GET'
      if (url.pathname === '/api/v1/auth/verifyToken') {
        return response({
          decoded: { id: userId, name: 'Lock Failure User', role: 'user' },
        })
      }
      if (url.pathname === '/api/v1/addresses' && method === 'GET') {
        return response(addressesResponse())
      }
      if (url.pathname === '/api/v2/cart' && method === 'GET') {
        return response(cartResponse(`failure-product-${index}`, 'Failure item'))
      }
      if (url.pathname.startsWith('/api/v1/orders/') && method === 'POST') {
        orderPostCount += 1
        return response({ message: 'Unexpected order POST' })
      }
      throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
    }, async () => {
      const app = await mountApp({ includeCheckoutPage: true })
      const storageDescriptor =
        Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
      const lockDescriptor =
        Object.getOwnPropertyDescriptor(browser.navigator, 'locks')
      try {
        await waitFor(
          () =>
            app.container.querySelector('.checkout-order-form') !== null &&
            app.container.querySelector('[data-auth-status]')?.textContent ===
              'authenticated' &&
            app.container.textContent?.includes(
              'Checking the persistent Cash Order safety record',
            ) === false,
          `${failureMode}: Checkout ready`,
        )
        await settle(0)

        if (failureMode === 'localStorage getter') {
          Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            get() {
              throw new Error('Mock localStorage getter failure')
            },
          })
        } else if (failureMode === 'localStorage write') {
          Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: {
              getItem: (key: string) => browser.localStorage.getItem(key),
              setItem: () => {
                throw new Error('Mock localStorage write failure')
              },
            },
          })
        } else if (failureMode === 'Web Locks unavailable') {
          Object.defineProperty(browser.navigator, 'locks', {
            configurable: true,
            value: undefined,
          })
        } else {
          Object.defineProperty(browser.navigator, 'locks', {
            configurable: true,
            value: {
              request: () => Promise.reject(new Error('Mock lock rejection')),
            },
          })
        }

        await submitCheckout(app.container)
        assert.equal(orderPostCount, 0, failureMode)
        assert.match(
          app.container.textContent ?? '',
          /persistent safety record or cross-tab lock could not be verified/i,
        )
      } finally {
        if (storageDescriptor) {
          Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
        }
        if (lockDescriptor) {
          Object.defineProperty(browser.navigator, 'locks', lockDescriptor)
        }
        await app.unmount()
      }
    })
  }
})

test('Cash success remains separate from Cart refresh failure and is never resubmitted', async () => {
  let orderPostCount = 0
  let cartGetCount = 0
  await writeStoredToken('checkout-refresh-warning-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-refresh-user',
          name: 'Checkout Refresh User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      if (cartGetCount > 1) {
        throw new Error('Mock cart refresh failure')
      }
      return response(cartResponse('checkout-refresh-product', 'Refresh item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      assert.equal(storedCashMarker('checkout-refresh-user')?.status, 'pending')
      return response({ message: 'Order accepted' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before order',
      )
      await submitCheckout(app.container)
      await waitFor(
        () =>
          app.container.textContent?.includes(
            'The order request succeeded, but the cart could not be refreshed.',
          ) === true,
        'order success and separate Cart refresh warning',
      )
      assert.equal(orderPostCount, 1)
      assert.equal(cartGetCount, 2)
      assert.equal(storedCashMarker('checkout-refresh-user')?.status, 'succeeded')

      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
      assert.match(
        app.container.textContent ?? '',
        /previous Cash Order received a successful HTTP response/i,
      )

      await click(app.container, '[data-toggle-checkout]')
      await click(app.container, '[data-toggle-checkout]')
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout remounted after successful Cash Order',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
    } finally {
      await app.unmount()
    }
  })
})

test('a successful Cash POST followed by an unchanged Cart GET remains blocked', async () => {
  let orderPostCount = 0
  let cartGetCount = 0
  await writeStoredToken('checkout-success-unchanged-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-success-unchanged-user',
          name: 'Checkout Unchanged User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-unchanged-product', 'Unchanged item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      return response({ message: 'Order accepted' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before successful order',
      )
      await submitCheckout(app.container)
      await waitFor(() => cartGetCount === 2, 'unchanged post-order Cart GET')
      await click(app.container, '[data-refresh]')
      await waitFor(() => cartGetCount === 3, 'second unchanged Cart GET')
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
      assert.match(
        app.container.textContent ?? '',
        /previous Cash Order received a successful HTTP response/i,
      )
    } finally {
      await app.unmount()
    }
  })
})

test('partial and complete Cart changes never allow a second Cash POST', async () => {
  const scenarios = [
    {
      name: 'product change',
      cart: cartResponse('checkout-after-product', 'Changed product'),
    },
    {
      name: 'quantity change',
      cart: cartResponse('checkout-before-product', 'Before order', {
        count: 2,
      }),
    },
    {
      name: 'price change',
      cart: cartResponse('checkout-before-product', 'Before order', {
        price: 24,
      }),
    },
    {
      name: 'added product while old product remains',
      cart: cartResponse(undefined, undefined, {
        products: [
          productLine('checkout-before-product', 'Before order'),
          productLine('checkout-added-product', 'Added product'),
        ],
      }),
    },
    {
      name: 'cart ID change',
      cart: cartResponse('checkout-before-product', 'Before order', {
        cartId: 'different-mock-cart-id',
      }),
    },
    {
      name: 'complete Cart replacement',
      cart: cartResponse('checkout-after-product', 'Changed cart', {
        cartId: 'different-mock-cart-id',
      }),
    },
  ]

  for (const [index, scenario] of scenarios.entries()) {
    let orderPostCount = 0
    let cartGetCount = 0
    const userId = `checkout-snapshot-user-${index}`
    await writeStoredToken(`checkout-snapshot-token-${index}`)

    await withMockFetch(async (input, init) => {
      const url = new URL(input.toString())
      const method = init?.method ?? 'GET'
      if (url.pathname === '/api/v1/auth/verifyToken') {
        return response({
          decoded: { id: userId, name: 'Snapshot User', role: 'user' },
        })
      }
      if (url.pathname === '/api/v1/addresses' && method === 'GET') {
        return response(addressesResponse())
      }
      if (url.pathname === '/api/v2/cart' && method === 'GET') {
        cartGetCount += 1
        return cartGetCount === 1
          ? response(cartResponse('checkout-before-product', 'Before order'))
          : response(scenario.cart)
      }
      if (url.pathname.startsWith('/api/v1/orders/') && method === 'POST') {
        orderPostCount += 1
        return response({ message: 'Order accepted' })
      }
      throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
    }, async () => {
      const app = await mountApp({ includeCheckoutPage: true })
      try {
        await waitFor(
          () =>
            app.container.querySelector('.checkout-order-form') !== null &&
            app.container.textContent?.includes(
              'Checking the persistent Cash Order safety record',
            ) === false,
          `${scenario.name}: initial Checkout ready`,
        )
        await submitCheckout(app.container)
        await waitFor(
          () => cartGetCount >= 2,
          `${scenario.name}: post-order Cart GET`,
        )
        await submitCheckout(app.container)
        assert.equal(orderPostCount, 1, scenario.name)
      } finally {
        await app.unmount()
      }
    })
  }
})

test('Cash timeout stays unknown across Cart GET, Checkout remount, and Provider remount', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let orderSignal: AbortSignal | undefined
  let orderPostCount = 0
  let cartGetCount = 0

  await writeStoredToken('checkout-unknown-remount-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-unknown-user',
          name: 'Checkout Unknown User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-unknown-product', 'Unknown item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      orderSignal = init?.signal ?? undefined
      orderStarted.resolve()
      return pendingOrder.promise
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let firstApp: Awaited<ReturnType<typeof mountApp>> | undefined
    let remountedApp: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      firstApp = await mountApp({
        includeCheckoutPage: true,
        requestTimeoutMs: 25,
      })
      await waitFor(
        () => firstApp?.container.querySelector('.checkout-order-form') !== null,
        'initial Checkout ready',
      )
      await submitCheckout(firstApp.container)
      await orderStarted.promise
      await waitFor(
        () => firstApp?.container.textContent?.includes(
          'unknown outcome',
        ) === true,
        'Cash outcome becomes unknown after timeout',
      )
      assert.equal(orderSignal?.aborted, true)
      assert.equal(orderPostCount, 1)

      await click(firstApp.container, '[data-refresh]')
      await waitFor(() => cartGetCount === 2, 'successful Cart GET')
      assert.ok(
        firstApp.container.textContent?.includes('unknown outcome'),
      )
      assert.equal(orderPostCount, 1)

      await click(firstApp.container, '[data-toggle-checkout]')
      await click(firstApp.container, '[data-toggle-checkout]')
      assert.ok(
        firstApp.container.textContent?.includes(
          'A previous Cash Order has an unknown outcome.',
        ),
      )
      await firstApp.unmount()
      firstApp = undefined

      remountedApp = await mountApp({
        includeCheckoutPage: true,
        requestTimeoutMs: 25,
      })
      await waitFor(
        () =>
          remountedApp?.container.querySelector('.checkout-order-form') !== null &&
          cartGetCount >= 3,
        'Checkout and CartProvider remounted',
      )
      assert.ok(
        remountedApp.container.textContent?.includes(
          'A previous Cash Order has an unknown outcome.',
        ),
      )
      await submitCheckout(remountedApp.container)
      assert.equal(orderPostCount, 1)
    } finally {
      pendingOrder.resolve(response({ message: 'Late order response' }))
      if (remountedApp) {
        await remountedApp.unmount()
      }
      if (firstApp) {
        await firstApp.unmount()
      }
    }
  })
})

test('Cash transport failure becomes unknown and prevents a second POST', async () => {
  let orderPostCount = 0
  await writeStoredToken('checkout-transport-unknown-token')
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: 'checkout-transport-user',
          name: 'Checkout Transport User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      return response(cartResponse('checkout-transport-product', 'Transport item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      throw new TypeError('Mock transport failure')
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready before transport failure',
      )
      await submitCheckout(app.container)
      await waitFor(
        () => app.container.textContent?.includes(
          'unknown outcome',
        ) === true,
        'transport failure is represented as unknown',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
    } finally {
      await app.unmount()
    }
  })
})

test('HTTP errors without a verified no-order contract remain unknown', async () => {
  for (const status of [400, 500]) {
    let orderPostCount = 0
    const userId = `cash-http-unknown-user-${status}`
    await writeStoredToken(`cash-http-unknown-token-${status}`)
    await withMockFetch(async (input, init) => {
      const url = new URL(input.toString())
      const method = init?.method ?? 'GET'
      if (url.pathname === '/api/v1/auth/verifyToken') {
        return response({
          decoded: { id: userId, name: 'HTTP Unknown User', role: 'user' },
        })
      }
      if (url.pathname === '/api/v1/addresses' && method === 'GET') {
        return response(addressesResponse())
      }
      if (url.pathname === '/api/v2/cart' && method === 'GET') {
        return response(cartResponse(`http-unknown-${status}`, 'HTTP item'))
      }
      if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
        orderPostCount += 1
        return response({ message: 'Unspecified Cash error' }, status)
      }
      throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
    }, async () => {
      const app = await mountApp({ includeCheckoutPage: true })
      try {
        await waitFor(
          () => app.container.querySelector('.checkout-order-form') !== null,
          `HTTP ${status}: Checkout ready`,
        )
        await submitCheckout(app.container)
        await waitFor(
          () => app.container.textContent?.includes('unknown outcome') === true,
          `HTTP ${status}: unknown result`,
        )
        await submitCheckout(app.container)
        assert.equal(orderPostCount, 1, `HTTP ${status}`)
      } finally {
        await app.unmount()
      }
    })
  }
})

test('Cash unknown survives logout, same-user Token rotation, Cart GET, and stale 401', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let signInCount = 0
  let orderPostCount = 0
  let cartGetCount = 0
  let firstOrderSignal: AbortSignal | undefined
  const stableUserId = 'cash-rotation-stable-user'
  await writeStoredToken('cash-rotation-initial-token')

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/verifyToken') {
      return response({
        decoded: {
          id: stableUserId,
          name: 'Cash Rotation User',
          role: 'user',
        },
      })
    }
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(
        signInCount,
        stableUserId,
        `cash-rotation-token-${signInCount}`,
      )
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('cash-rotation-product', 'Rotation item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      firstOrderSignal = init?.signal ?? undefined
      orderStarted.resolve()
      return pendingOrder.promise
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    let app: Awaited<ReturnType<typeof mountApp>> | undefined
    try {
      app = await mountApp({
        includeCheckoutPage: true,
        requestTimeoutMs: 25,
      })
      await waitFor(
        () => app?.container.querySelector('.checkout-order-form') !== null,
        'Checkout ready for first session',
      )
      await submitCheckout(app.container)
      await orderStarted.promise
      await waitFor(
        () => app?.container.textContent?.includes(
          'unknown outcome',
        ) === true,
        'Cash outcome becomes unknown',
      )
      assert.equal(firstOrderSignal?.aborted, true)
      assert.equal(orderPostCount, 1)

      await click(app.container, '[data-logout]')
      await waitFor(
        () =>
          app?.container.querySelector('[data-auth-status]')?.textContent ===
            'unauthenticated',
        'logout after unknown Cash outcome',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app?.container.querySelector('[data-auth-user-id]')?.textContent ===
            stableUserId &&
          app?.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          cartGetCount >= 2,
        'same stable user authenticated with a rotated Token',
      )

      await click(app.container, '[data-toggle-checkout]')
      await click(app.container, '[data-toggle-checkout]')
      await waitFor(
        () => app?.container.querySelector('.checkout-order-form') !== null,
        'Checkout remounted under the rotated Token',
      )
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)

      await React.act(async () => {
        pendingOrder.resolve(response({ message: 'Late unauthorized' }, 401))
        await settle(0)
      })
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.match(app.container.textContent ?? '', /unknown outcome/i)
      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
    } finally {
      pendingOrder.resolve(response({ message: 'Late unauthorized' }, 401))
      if (app) {
        await app.unmount()
      }
    }
  })
})

test('Cash unknown for one stable user does not block a different user', async () => {
  const firstOrderStarted = deferred<void>()
  let signInCount = 0
  let orderPostCount = 0
  let cartGetCount = 0
  const firstPendingOrder = deferred<Response>()
  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(
        signInCount,
        `cash-isolation-user-${signInCount}`,
        `cash-isolation-token-${signInCount}`,
      )
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('cash-isolation-product', 'Isolation item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      if (orderPostCount === 1) {
        firstOrderStarted.resolve()
        return firstPendingOrder.promise
      }
      return response({ message: 'Second user order accepted' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true, requestTimeoutMs: 25 })
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () => app.container.querySelector('.checkout-order-form') !== null,
        'first user Checkout ready',
      )
      await submitCheckout(app.container)
      await firstOrderStarted.promise
      await waitFor(
        () => app.container.textContent?.includes('unknown outcome') === true,
        'first user Cash outcome unknown',
      )

      await click(app.container, '[data-logout]')
      await waitFor(
        () => app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'first user logged out',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-user-id]')?.textContent ===
            'cash-isolation-user-2' &&
          cartGetCount >= 2,
        'second user with distinct stable ID loaded',
      )

      await submitCheckout(app.container)
      await waitFor(() => orderPostCount === 2, 'second user order submitted')
      assert.equal(orderPostCount, 2)
    } finally {
      firstPendingOrder.resolve(response({ message: 'Late response' }))
      await app.unmount()
    }
  })
})

test('a stale Checkout 401 cannot log out or update a relogged-in session', async () => {
  const pendingOrder = deferred<Response>()
  const orderStarted = deferred<void>()
  let signInCount = 0
  let orderPostCount = 0
  let cartGetCount = 0

  await withMockFetch(async (input, init) => {
    const url = new URL(input.toString())
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/v1/auth/signin') {
      signInCount += 1
      return signInResponse(signInCount)
    }
    if (url.pathname === '/api/v1/addresses' && method === 'GET') {
      return response(addressesResponse())
    }
    if (url.pathname === '/api/v2/cart' && method === 'GET') {
      cartGetCount += 1
      return response(cartResponse('checkout-auth-product', 'Auth item'))
    }
    if (url.pathname === '/api/v1/orders/mock-cart-id' && method === 'POST') {
      orderPostCount += 1
      if (orderPostCount === 1) {
        orderStarted.resolve()
        return pendingOrder.promise
      }
      return response({ message: 'Second user order accepted' })
    }
    throw new Error(`Unexpected mocked request: ${method} ${url.pathname}`)
  }, async () => {
    const app = await mountApp({ includeCheckoutPage: true })
    try {
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          app.container.querySelector('.checkout-order-form') !== null,
        'first user authenticated and Checkout loaded',
      )
      await submitCheckout(app.container)
      await orderStarted.promise
      assert.equal(orderPostCount, 1)

      await click(app.container, '[data-logout]')
      await waitFor(
        () => app.container.querySelector('[data-auth-status]')?.textContent ===
          'unauthenticated',
        'logout while Cash request is pending',
      )
      await click(app.container, '[data-login]')
      await waitFor(
        () =>
          app.container.querySelector('[data-auth-status]')?.textContent ===
            'authenticated' &&
          app.container.querySelector('[data-auth-user]')?.textContent ===
            'Mock User 2' &&
          cartGetCount === 2,
        'new generation signed in with the same token',
      )

      await submitCheckout(app.container)
      assert.equal(orderPostCount, 1)
      assert.match(
        app.container.textContent ?? '',
        /another checkout is already in progress/i,
      )

      await React.act(async () => {
        pendingOrder.resolve(response({ message: 'Unauthorized' }, 401))
        await settle(0)
      })
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
      assert.equal(
        app.container.querySelector('[data-auth-user]')?.textContent,
        'Mock User 2',
      )
      assert.doesNotMatch(
        app.container.textContent ?? '',
        /Request failed \(HTTP 401\)/,
      )

      await submitCheckout(app.container)
      await waitFor(() => orderPostCount === 2, 'new session submits after old lock releases')
      assert.equal(
        app.container.querySelector('[data-auth-status]')?.textContent,
        'authenticated',
      )
    } finally {
      pendingOrder.resolve(response({ message: 'Late unauthorized response' }, 401))
      await app.unmount()
    }
  })
})
