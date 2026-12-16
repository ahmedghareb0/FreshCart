import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiError } from '../src/services/api.ts'
import {
  addToCart,
  applyCoupon,
  clearCart,
  getCart,
  updateCartItem,
} from '../src/services/cart.service.ts'
import { CartConcurrencyCoordinator } from '../src/utils/cart-concurrency.ts'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function withMockFetch(handler, run) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = handler
  try {
    await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

function mutationCallbacks(session, operation, mutate, overrides = {}) {
  return {
    operation,
    mutate: () => mutate(session.token),
    synchronize: async () => true,
    isSessionCurrent: () => true,
    isUnauthorized: (error) => error instanceof ApiError && error.status === 401,
    isUncertain: () => false,
    onUnauthorized: () => {},
    onPendingChange: () => {},
    ...overrides,
  }
}

function checkoutCallbacks(execute, overrides = {}) {
  return {
    execute,
    isSessionCurrent: () => true,
    ...overrides,
  }
}

let nextSessionGeneration = 1

function activate(coordinator, token) {
  const session = { token, generation: nextSessionGeneration++ }
  coordinator.activate(session)
  return session
}

test('a stale 401 from an old session cannot log out the active session', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const response = deferred()
  const started = deferred()
  let logoutCalls = 0

  await withMockFetch(async () => {
    started.resolve()
    return response.promise
  }, async () => {
    const userA = activate(coordinator, 'user-a-token')
    const operation = coordinator.runMutation(
      userA,
      mutationCallbacks(
        userA,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
        {
          onUnauthorized: () => {
            if (coordinator.isCurrentSession(userA)) {
              logoutCalls += 1
            }
          },
        },
      ),
    )
    await started.promise
    activate(coordinator, 'user-b-token')
    response.resolve(jsonResponse({ message: 'Unauthorized' }, 401))

    assert.deepEqual(await operation, { status: 'stale' })
    assert.equal(logoutCalls, 0)
  })
})

test('an old mutation cannot invalidate a new session cart fetch', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const oldMutationResponse = deferred()
  const newCartResponse = deferred()
  const mutationStarted = deferred()
  const cartFetchStarted = deferred()
  let newCart

  await withMockFetch(async (_input, init) => {
    if (new Headers(init.headers).get('token') === 'user-a-token') {
      mutationStarted.resolve()
      return oldMutationResponse.promise
    }
    cartFetchStarted.resolve()
    return newCartResponse.promise
  }, async () => {
    const userA = activate(coordinator, 'user-a-token')
    const oldMutation = coordinator.runMutation(
      userA,
      mutationCallbacks(
        userA,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
      ),
    )
    await mutationStarted.promise

    const userB = activate(coordinator, 'user-b-token')
    const userBVersion = coordinator.requestVersion(userB)
    const newCartRequest = getCart(userB.token).then((cart) => {
      if (coordinator.isCurrentRequest(userB, userBVersion)) {
        newCart = cart
      }
    })
    await cartFetchStarted.promise

    oldMutationResponse.resolve(jsonResponse({ message: 'Added' }))
    assert.deepEqual(await oldMutation, { status: 'stale' })
    assert.equal(coordinator.requestVersion(userB), userBVersion)
    assert.equal(coordinator.isCurrentRequest(userB, userBVersion), true)

    newCartResponse.resolve(jsonResponse({ data: { _id: 'cart-b', products: [] } }))
    await newCartRequest
    assert.equal(newCart.data._id, 'cart-b')
  })
})

test('a late GET response from an old session cannot replace the new session cart', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const oldResponse = deferred()
  const newResponse = deferred()
  const oldStarted = deferred()
  const newStarted = deferred()
  const visibleCarts = []

  await withMockFetch(async (_input, init) => {
    if (new Headers(init.headers).get('token') === 'user-a-token') {
      oldStarted.resolve()
      return oldResponse.promise
    }
    newStarted.resolve()
    return newResponse.promise
  }, async () => {
    const userA = activate(coordinator, 'user-a-token')
    const oldVersion = coordinator.requestVersion(userA)
    const oldRequest = getCart(userA.token).then((cart) => {
      if (coordinator.isCurrentRequest(userA, oldVersion)) {
        visibleCarts.push(cart.data._id)
      }
    })
    await oldStarted.promise

    const userB = activate(coordinator, 'user-b-token')
    const newVersion = coordinator.requestVersion(userB)
    const newRequest = getCart(userB.token).then((cart) => {
      if (coordinator.isCurrentRequest(userB, newVersion)) {
        visibleCarts.push(cart.data._id)
      }
    })
    await newStarted.promise

    newResponse.resolve(jsonResponse({ data: { _id: 'cart-b', products: [] } }))
    await newRequest
    oldResponse.resolve(jsonResponse({ data: { _id: 'cart-a', products: [] } }))
    await oldRequest

    assert.deepEqual(visibleCarts, ['cart-b'])
  })
})

test('clear-cart blocks item mutations until the clear request completes', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const clearResponse = deferred()
  const clearStarted = deferred()
  const requests = []

  await withMockFetch(async (_input, init) => {
    requests.push(init.method)
    if (init.method === 'DELETE') {
      clearStarted.resolve()
      return clearResponse.promise
    }
    return jsonResponse({ message: 'Added' })
  }, async () => {
    const session = activate(coordinator, 'cart-token')
    const clearing = coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'clear' },
        clearCart,
      ),
    )
    await clearStarted.promise

    const blockedAdd = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
      ),
    )
    assert.deepEqual(blockedAdd, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })
    assert.deepEqual(requests, ['DELETE'])

    clearResponse.resolve(jsonResponse({ message: 'Cleared' }))
    assert.deepEqual(await clearing, { status: 'success' })
  })
})

test('coupon application blocks item mutations under the shared-cart lock', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const couponResponse = deferred()
  const couponStarted = deferred()
  const requests = []

  await withMockFetch(async (_input, init) => {
    requests.push(init.method)
    couponStarted.resolve()
    return couponResponse.promise
  }, async () => {
    const session = activate(coordinator, 'cart-token')
    const applying = coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'coupon' },
        (token) => applyCoupon(token, 'MOCK-CODE'),
      ),
    )
    await couponStarted.promise

    const blockedUpdate = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => updateCartItem(token, 'product-a', 2),
      ),
    )
    assert.deepEqual(blockedUpdate, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })
    assert.deepEqual(requests, ['PUT'])

    couponResponse.resolve(jsonResponse({ message: 'Coupon applied' }))
    assert.deepEqual(await applying, { status: 'success' })
  })
})

test('mutations for different tokens do not block each other', async () => {
  const coordinatorA = new CartConcurrencyCoordinator()
  const coordinatorB = new CartConcurrencyCoordinator()
  const responseA = deferred()
  const responseB = deferred()
  const startedA = deferred()
  const startedB = deferred()
  const requests = []

  await withMockFetch(async (_input, init) => {
    const token = new Headers(init.headers).get('token')
    requests.push(token)
    if (token === 'isolated-token-a') {
      startedA.resolve()
      return responseA.promise
    }
    startedB.resolve()
    return responseB.promise
  }, async () => {
    const sessionA = activate(coordinatorA, 'isolated-token-a')
    const sessionB = activate(coordinatorB, 'isolated-token-b')
    const mutationA = coordinatorA.runMutation(
      sessionA,
      mutationCallbacks(
        sessionA,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
      ),
    )
    await startedA.promise

    const mutationB = coordinatorB.runMutation(
      sessionB,
      mutationCallbacks(
        sessionB,
        { kind: 'clear' },
        clearCart,
      ),
    )
    await startedB.promise
    assert.deepEqual(requests, ['isolated-token-a', 'isolated-token-b'])

    responseA.resolve(jsonResponse({ message: 'Added' }))
    responseB.resolve(jsonResponse({ message: 'Cleared' }))
    assert.deepEqual(await mutationA, { status: 'success' })
    assert.deepEqual(await mutationB, { status: 'success' })
  })
})

test('item, clear, and coupon operations share one lock across coordinators', async () => {
  const operations = [
    {
      kind: 'item',
      operation: { kind: 'item', productId: 'product-a' },
      mutate: (token) => addToCart(token, 'product-a'),
    },
    {
      kind: 'clear',
      operation: { kind: 'clear' },
      mutate: clearCart,
    },
    {
      kind: 'coupon',
      operation: { kind: 'coupon' },
      mutate: (token) => applyCoupon(token, 'MOCK-CODE'),
    },
  ]

  for (const activeOperation of operations) {
    const coordinatorA = new CartConcurrencyCoordinator()
    const coordinatorB = new CartConcurrencyCoordinator()
    const pendingResponse = deferred()
    const started = deferred()
    let requestCount = 0

    await withMockFetch(async () => {
      requestCount += 1
      started.resolve()
      return pendingResponse.promise
    }, async () => {
      const sessionA = activate(coordinatorA, 'shared-operation-token')
      const sessionB = activate(coordinatorB, 'shared-operation-token')
      const activeMutation = coordinatorA.runMutation(
        sessionA,
        mutationCallbacks(
          sessionA,
          activeOperation.operation,
          (token) => activeOperation.mutate(token),
        ),
      )
      await started.promise

      for (const attemptedOperation of operations) {
        const blocked = await coordinatorB.runMutation(
          sessionB,
          mutationCallbacks(
            sessionB,
            attemptedOperation.operation,
            (token) => attemptedOperation.mutate(token),
          ),
        )
        assert.deepEqual(blocked, {
          status: 'blocked',
          reason: 'operation-in-progress',
        })
      }
      assert.equal(requestCount, 1)

      pendingResponse.resolve(jsonResponse({ message: 'Completed' }))
      assert.deepEqual(await activeMutation, { status: 'success' })
    })
  }
})

test('a successful mutation with a failed refresh reports synchronization failure separately', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  let postCount = 0
  let refreshCount = 0

  await withMockFetch(async (_input, init) => {
    if (init.method === 'POST') {
      postCount += 1
      return jsonResponse({ message: 'Added' })
    }
    refreshCount += 1
    throw new Error('Mock refresh failure')
  }, async () => {
    const session = activate(coordinator, 'cart-token')
    const result = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
        {
          synchronize: async () => {
            await getCart(session.token)
            return true
          },
        },
      ),
    )

    assert.equal(result.status, 'success')
    assert.match(
      result.synchronizationError.originalError.message,
      /Mock refresh failure/,
    )
    assert.equal(postCount, 1)
    assert.equal(refreshCount, 1)
  })
})

test('a failed mutation and failed synchronization preserve the last confirmed snapshot', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const confirmedSnapshot = { cartId: 'confirmed-cart', count: 2 }
  let visibleSnapshot = confirmedSnapshot
  let requestCount = 0

  await withMockFetch(async () => {
    requestCount += 1
    return jsonResponse({ message: 'Mock failure' }, 500)
  }, async () => {
    const session = activate(coordinator, 'cart-token')
    const result = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => updateCartItem(token, 'product-a', 3),
        {
          synchronize: async () => {
            const response = await getCart(session.token)
            visibleSnapshot = response
            return true
          },
        },
      ),
    )

    assert.equal(result.status, 'failure')
    assert.equal(result.error.status, 500)
    assert.equal(result.synchronizationError.status, 500)
    assert.equal(visibleSnapshot, confirmedSnapshot)
    assert.equal(requestCount, 2)
  })
})

test('blocked operations are explicit and cannot be mistaken for successful mutations', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const pendingRequest = deferred()
  const started = deferred()

  await withMockFetch(async () => {
    started.resolve()
    return pendingRequest.promise
  }, async () => {
    const session = activate(coordinator, 'cart-token')
    const first = coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => addToCart(token, 'product-a'),
      ),
    )
    await started.promise

    const second = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-b' },
        (token) => addToCart(token, 'product-b'),
      ),
    )
    assert.deepEqual(second, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })

    pendingRequest.resolve(jsonResponse({ message: 'Added' }))
    assert.deepEqual(await first, { status: 'success' })
  })
})

test('mutation locks release after success, API failure, and thrown exceptions', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const session = activate(coordinator, 'cart-token')
  const pendingChanges = []

  const successful = await coordinator.runMutation(
    session,
    mutationCallbacks(session, { kind: 'clear' }, async () => {}, {
      onPendingChange: (pending) => pendingChanges.push(pending),
    }),
  )
  assert.deepEqual(successful, { status: 'success' })
  assert.equal(coordinator.pendingOperation(session), null)

  await withMockFetch(async () => jsonResponse({ message: 'Mock failure' }, 500), async () => {
    const failed = await coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'product-a' },
        (token) => updateCartItem(token, 'product-a', 2),
        {
          onPendingChange: (pending) => pendingChanges.push(pending),
        },
      ),
    )
    assert.equal(failed.status, 'failure')
    assert.equal(coordinator.pendingOperation(session), null)
  })

  const next = await coordinator.runMutation(
    session,
    mutationCallbacks(
      session,
      { kind: 'clear' },
      async () => {
        throw new Error('Mock thrown exception')
      },
      {
        onPendingChange: (pending) => pendingChanges.push(pending),
      },
    ),
  )
  assert.equal(next.status, 'failure')
  assert.equal(coordinator.pendingOperation(session), null)
  assert.deepEqual(pendingChanges, [true, false, true, false, true, false])
})

test('a pending cart mutation blocks checkout under the same token lock', async () => {
  const coordinator = new CartConcurrencyCoordinator()
  const response = deferred()
  const started = deferred()
  let postCount = 0

  await withMockFetch(async () => {
    postCount += 1
    started.resolve()
    return response.promise
  }, async () => {
    const session = activate(coordinator, 'checkout-lock-token')
    const mutation = coordinator.runMutation(
      session,
      mutationCallbacks(
        session,
        { kind: 'item', productId: 'item-a' },
        (token) => addToCart(token, 'item-a'),
      ),
    )
    await started.promise

    const checkout = await coordinator.reserveCheckout(
      session,
      checkoutCallbacks(async () => 'order-result'),
    )
    assert.deepEqual(checkout, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })
    assert.equal(postCount, 1)

    response.resolve(jsonResponse({ message: 'Added' }))
    assert.deepEqual(await mutation, { status: 'success' })
  })
})

test('checkout reservation blocks cart mutations and concurrent checkout instances', async () => {
  const coordinatorA = new CartConcurrencyCoordinator()
  const coordinatorB = new CartConcurrencyCoordinator()
  const checkoutResponse = deferred()
  const checkoutStarted = deferred()
  const requests = []

  await withMockFetch(async (_input, init) => {
    requests.push(init.method)
    checkoutStarted.resolve()
    return checkoutResponse.promise
  }, async () => {
    const sessionA = activate(coordinatorA, 'checkout-lock-token')
    const sessionB = activate(coordinatorB, 'checkout-lock-token')
    const checkout = coordinatorA.reserveCheckout(
      sessionA,
      checkoutCallbacks(async () => {
        await fetch('/mock-checkout', { method: 'POST' })
        return 'order-result'
      }),
    )
    await checkoutStarted.promise

    const blockedMutation = await coordinatorB.runMutation(
      sessionB,
      mutationCallbacks(
        sessionB,
        { kind: 'clear' },
        (token) => clearCart(token),
      ),
    )
    const blockedCheckout = await coordinatorB.reserveCheckout(
      sessionB,
      checkoutCallbacks(async () => {
        requests.push('duplicate-checkout')
      }),
    )
    assert.deepEqual(blockedMutation, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })
    assert.deepEqual(blockedCheckout, {
      status: 'blocked',
      reason: 'operation-in-progress',
    })
    assert.deepEqual(requests, ['POST'])

    checkoutResponse.resolve(jsonResponse({ message: 'Accepted' }))
    assert.deepEqual(await checkout, {
      status: 'success',
      value: 'order-result',
    })
  })
})

test('checkout locks isolate tokens and remain held after provider deactivation', async () => {
  const coordinatorA = new CartConcurrencyCoordinator()
  const coordinatorB = new CartConcurrencyCoordinator()
  const coordinatorDifferentToken = new CartConcurrencyCoordinator()
  const pendingCheckout = deferred()
  const checkoutStarted = deferred()
  let checkoutExecutions = 0

  const sessionA = activate(coordinatorA, 'checkout-remount-token')
  const sessionB = activate(coordinatorB, 'checkout-remount-token')
  const sessionC = activate(coordinatorDifferentToken, 'different-checkout-token')

  const firstCheckout = coordinatorA.reserveCheckout(
    sessionA,
    checkoutCallbacks(async () => {
      checkoutExecutions += 1
      checkoutStarted.resolve()
      return pendingCheckout.promise
    }),
  )
  await checkoutStarted.promise
  coordinatorA.deactivate(sessionA)

  const blockedRemountCheckout = await coordinatorB.reserveCheckout(
    sessionB,
    checkoutCallbacks(async () => {
      checkoutExecutions += 1
    }),
  )
  assert.deepEqual(blockedRemountCheckout, {
    status: 'blocked',
    reason: 'operation-in-progress',
  })

  const independentCheckout = coordinatorDifferentToken.reserveCheckout(
    sessionC,
    checkoutCallbacks(async () => 'different-token-result'),
  )
  assert.deepEqual(await independentCheckout, {
    status: 'success',
    value: 'different-token-result',
  })
  assert.equal(checkoutExecutions, 1)

  pendingCheckout.resolve('first-result')
  assert.deepEqual(await firstCheckout, { status: 'stale' })
  assert.deepEqual(
    await coordinatorB.reserveCheckout(
      sessionB,
      checkoutCallbacks(async () => 'after-release'),
    ),
    { status: 'success', value: 'after-release' },
  )
})
