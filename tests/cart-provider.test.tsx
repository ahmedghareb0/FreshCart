import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { useEffect, useState } from 'react'
import { Window } from 'happy-dom'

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

function productLine(productId: string, title: string) {
  return {
    _id: `line-${productId}`,
    count: 1,
    price: 12,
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

function cartResponse(productId?: string, title?: string) {
  return {
    data: {
      _id: 'mock-cart-id',
      products: productId && title
        ? [productLine(productId, title)]
        : [],
    },
  }
}

const browser = new Window({ url: 'http://localhost:3000' })
let authLockQueue = Promise.resolve()
const authLocks = {
  request<T>(
    name: string,
    _options: LockOptions,
    callback: LockGrantedCallback<T>,
  ): Promise<T> {
    const operation = authLockQueue.then(() =>
      callback({ name, mode: 'exclusive' } as Lock),
    )
    authLockQueue = operation.then(() => undefined, () => undefined)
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
const { useAuth } = await import('../src/context/useAuth.ts')
const { useCart } = await import('../src/context/useCart.ts')
const {
  authSessionStorage,
  AUTH_OPERATION_REVISION_KEY,
  AUTH_STORAGE_KEY,
} = await import('../src/services/auth-session-storage.ts')

type TestHarnessProps = {
  captureLogout?: (logout: () => void) => void
  includeCartPage?: boolean
  requestTimeoutMs?: number
  strictMode?: boolean
}

function TestHarness({
  captureLogout,
  includeCartPage = false,
}: TestHarnessProps) {
  const auth = useAuth()
  const cart = useCart()
  const [operationResult, setOperationResult] = useState('')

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

function signInResponse(count: number) {
  return response({
    token: 'same-mock-token',
    user: {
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
