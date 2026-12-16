import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AuthSessionStorage,
  AuthStorageCoordinationUnavailableError,
  AuthStorageDataError,
  AUTH_OPERATION_REVISION_KEY,
  AUTH_STORAGE_KEY,
  AUTH_STORAGE_LOCK_NAME,
} from '../src/services/auth-session-storage.ts'

class MemoryStorage {
  values = new Map()
  failNextSet = false
  failNextRemove = false

  getItem(key) {
    return this.values.get(key) ?? null
  }

  setItem(key, value) {
    if (this.failNextSet) {
      this.failNextSet = false
      throw new Error('Mock storage write failed')
    }
    this.values.set(key, String(value))
  }

  removeItem(key) {
    if (this.failNextRemove) {
      this.failNextRemove = false
      throw new Error('Mock storage removal failed')
    }
    this.values.delete(key)
  }
}

class SharedLockManager {
  tail = Promise.resolve()
  active = 0
  maximumActive = 0
  failNext = false

  request(name, options, callback) {
    assert.equal(name, AUTH_STORAGE_LOCK_NAME)
    assert.equal(options.mode, 'exclusive')
    if (this.failNext) {
      this.failNext = false
      return Promise.reject(new Error('Mock lock request failed'))
    }
    const operation = this.tail.then(async () => {
      this.active += 1
      this.maximumActive = Math.max(this.maximumActive, this.active)
      assert.equal(this.active, 1)
      try {
        return await callback()
      } finally {
        this.active -= 1
      }
    })
    this.tail = operation.then(() => undefined, () => undefined)
    return operation
  }
}

function createClients() {
  const localStorage = new MemoryStorage()
  const locks = new SharedLockManager()
  function client(name) {
    let id = 0
    const sessionStorage = new MemoryStorage()
    return {
      storage: new AuthSessionStorage(
        () => ({ localStorage, sessionStorage, locks }),
        () => `${name}-${++id}`,
      ),
      sessionStorage,
      locks,
    }
  }
  return { localStorage, locks, a: client('tab-a'), b: client('tab-b') }
}

function record(storage) {
  const raw = storage.getItem(AUTH_STORAGE_KEY)
  return raw ? JSON.parse(raw) : null
}

async function writeSession(client, token, rememberMe = true) {
  const reservation = await client.storage.reserveOperation(
    rememberMe ? 'localStorage' : 'sessionStorage',
  )
  const session = await client.storage.writeSession(
    token,
    rememberMe,
    reservation.revision,
  )
  assert.ok(session)
  return session
}

test('A: logout invalidates a pending login even when no session is stored', async () => {
  const { localStorage, a } = createClients()
  const login = await a.storage.reserveOperation()
  assert.equal(await a.storage.readSession(), null)

  assert.equal(await a.storage.logoutAndInvalidate(null), true)
  assert.equal(
    await a.storage.writeSession('late-token', true, login.revision),
    null,
  )
  assert.equal(await a.storage.readSession(), null)
  assert.notEqual(
    localStorage.getItem(AUTH_OPERATION_REVISION_KEY),
    login.revision,
  )
})

test('B: latest-started login alone may commit, even if it fails', async () => {
  const { localStorage, a, b } = createClients()
  const loginA = await a.storage.reserveOperation()
  const loginB = await b.storage.reserveOperation()

  const resultB = await b.storage.writeSession(
    'token-b',
    true,
    loginB.revision,
  )
  const lateResultA = await a.storage.writeSession(
    'token-a',
    true,
    loginA.revision,
  )
  assert.ok(resultB)
  assert.equal(lateResultA, null)
  assert.equal(record(localStorage).token, 'token-b')

  const loginC = await a.storage.reserveOperation()
  const loginD = await b.storage.reserveOperation()
  assert.notEqual(loginD.revision, loginC.revision)
  // The newer request fails before writeSession; its reservation still wins.
  assert.equal(
    await a.storage.writeSession('older-success', true, loginC.revision),
    null,
  )
  assert.equal(record(localStorage).token, 'token-b')
})

test('C: a cross-tab logout reservation invalidates an older pending login', async () => {
  const { localStorage, a, b } = createClients()
  const pendingLogin = await a.storage.reserveOperation()

  assert.equal(await b.storage.logoutAndInvalidate(null), true)
  assert.equal(
    await a.storage.writeSession(
      'late-login-token',
      true,
      pendingLogin.revision,
    ),
    null,
  )
  assert.equal(record(localStorage), null)
})

test('C: stale cross-tab 401 and logout cannot clear a newer owner', async () => {
  const { localStorage, a, b } = createClients()
  const sessionA = await writeSession(a, 'token-a')
  const sessionB = await writeSession(b, 'token-b')

  assert.equal(
    await a.storage.clearIfOwned(sessionA, () => true, sessionA.revision),
    false,
  )
  assert.equal(await a.storage.logoutAndInvalidate(sessionA), false)
  assert.equal(record(localStorage).token, 'token-b')
  assert.equal(record(localStorage).ownershipId, sessionB.ownershipId)
  assert.equal(await b.storage.logoutAndInvalidate(sessionB), true)
  assert.equal(await b.storage.readSession(), null)
})

test('C: same-token login receives a new owner and rejects the old session', async () => {
  const { localStorage, a, b } = createClients()
  const sessionA = await writeSession(a, 'same-token')
  const sessionB = await writeSession(b, 'same-token')

  assert.notEqual(sessionB.ownershipId, sessionA.ownershipId)
  assert.notEqual(sessionB.revision, sessionA.revision)
  assert.equal(await a.storage.clearIfOwned(sessionA), false)
  assert.equal(record(localStorage).ownershipId, sessionB.ownershipId)
})

test('D: sessionStorage is tab-local and unaffected by another tab login', async () => {
  const { localStorage, a, b } = createClients()
  const sessionA = await writeSession(a, 'session-a', false)
  const sessionB = await writeSession(b, 'shared-b', true)

  assert.equal((await a.storage.readSession()).token, 'session-a')
  assert.equal((await b.storage.readSession()).token, 'shared-b')
  assert.equal(await a.storage.logoutAndInvalidate(sessionA), true)
  assert.equal(await a.storage.readSession(), null)
  assert.equal((await b.storage.readSession()).token, 'shared-b')
  assert.equal(record(localStorage).token, 'shared-b')
})

test('E: stale same-tab logout cannot clear a newer sessionStorage owner', async () => {
  const localStorage = new MemoryStorage()
  const sessionStorage = new MemoryStorage()
  const locks = new SharedLockManager()
  const client = (name) => {
    let id = 0
    return new AuthSessionStorage(
      () => ({ localStorage, sessionStorage, locks }),
      () => `${name}-${++id}`,
    )
  }
  const oldClient = client('old-provider')
  const newClient = client('new-provider')
  const oldSession = await writeSession(
    { storage: oldClient },
    'same-tab-old',
    false,
  )
  const newSession = await writeSession(
    { storage: newClient },
    'same-tab-new',
    false,
  )

  assert.equal(await oldClient.logoutAndInvalidate(oldSession), false)
  assert.equal((await newClient.readSession()).token, 'same-tab-new')
  assert.equal(
    (await newClient.readSession()).ownershipId,
    newSession.ownershipId,
  )
})

test('E: independent clients serialize writes and stale clears', async () => {
  const { localStorage, locks, a, b } = createClients()
  const sessionA = await writeSession(a, 'token-a')
  const loginB = await b.storage.reserveOperation()
  const writeB = b.storage.writeSession('token-b', true, loginB.revision)
  const staleClearA = a.storage.clearIfOwned(
    sessionA,
    () => true,
    sessionA.revision,
  )
  const [sessionB, clearedA] = await Promise.all([writeB, staleClearA])

  assert.ok(sessionB)
  assert.equal(clearedA, false)
  assert.equal(locks.maximumActive, 1)
  assert.equal(record(localStorage).token, 'token-b')

  localStorage.failNextSet = true
  await assert.rejects(
    a.storage.reserveOperation(),
    /Mock storage write failed/,
  )
  assert.equal(locks.active, 0)
  assert.equal((await b.storage.readSession()).token, 'token-b')
})

test('F: unavailable or rejected locks and corrupt storage fail closed', async () => {
  const localStorage = new MemoryStorage()
  const sessionStorage = new MemoryStorage()
  localStorage.setItem(AUTH_STORAGE_KEY, 'legacy-token')
  const noLocks = new AuthSessionStorage(
    () => ({ localStorage, sessionStorage }),
    () => 'test-id',
  )
  await assert.rejects(
    noLocks.readSession(),
    AuthStorageCoordinationUnavailableError,
  )
  assert.equal(localStorage.getItem(AUTH_STORAGE_KEY), 'legacy-token')

  const rejectingLocks = {
    request: () => Promise.reject(new Error('lock denied')),
  }
  const rejected = new AuthSessionStorage(
    () => ({ localStorage, sessionStorage, locks: rejectingLocks }),
    () => 'test-id',
  )
  await assert.rejects(rejected.reserveOperation(), /lock denied/)
  assert.equal(localStorage.getItem(AUTH_STORAGE_KEY), 'legacy-token')

  const locks = new SharedLockManager()
  const corrupt = new AuthSessionStorage(
    () => ({ localStorage, sessionStorage, locks }),
    () => 'test-id',
  )
  localStorage.setItem(AUTH_STORAGE_KEY, '{"kind":"broken"}')
  await assert.rejects(corrupt.readSession(), AuthStorageDataError)
})

test('A-E: synchronous environment and lock failures reject instead of escaping', async () => {
  const sessionStorage = new MemoryStorage()
  const localStorage = new MemoryStorage()
  const locks = new SharedLockManager()
  const storageWith = (getEnvironment) =>
    new AuthSessionStorage(getEnvironment, () => 'test-id')
  const baseEnvironment = { localStorage, sessionStorage, locks }
  const cases = [
    [
      'localStorage getter',
      () => {
        const environment = { sessionStorage, locks: baseEnvironment.locks }
        Object.defineProperty(environment, 'localStorage', {
          get() {
            throw new Error('localStorage getter failed')
          },
        })
        return environment
      },
      /localStorage getter failed/,
    ],
    [
      'sessionStorage getter',
      () => {
        const environment = { localStorage, locks: baseEnvironment.locks }
        Object.defineProperty(environment, 'sessionStorage', {
          get() {
            throw new Error('sessionStorage getter failed')
          },
        })
        return environment
      },
      /sessionStorage getter failed/,
    ],
    [
      'locks getter',
      () => {
        const environment = { ...baseEnvironment }
        Object.defineProperty(environment, 'locks', {
          get() {
            throw new Error('locks getter failed')
          },
        })
        return environment
      },
      /locks getter failed/,
    ],
    [
      'synchronous request throw',
      () => ({
        ...baseEnvironment,
        locks: {
          request() {
            throw new Error('synchronous lock request failed')
          },
        },
      }),
      /synchronous lock request failed/,
    ],
    [
      'rejected request',
      () => ({
        ...baseEnvironment,
        locks: {
          request() {
            return Promise.reject(new Error('lock request rejected'))
          },
        },
      }),
      /lock request rejected/,
    ],
  ]

  for (const [description, getEnvironment, expectedError] of cases) {
    const client = storageWith(getEnvironment)
    let result
    assert.doesNotThrow(() => {
      result = client.readSnapshot()
    }, description)
    await assert.rejects(result, expectedError, description)
  }
})

test('F: partial rememberMe writes never reactivate a tab session', async () => {
  const first = createClients()
  await writeSession(first.a, 'old-tab-session', false)
  const reservation = await first.a.storage.reserveOperation('localStorage')
  first.localStorage.failNextSet = true
  await assert.rejects(
    first.a.storage.writeSession('new-shared-session', true, reservation.revision),
    /Mock storage write failed/,
  )
  assert.equal(await first.a.storage.readSession(), null)
  assert.equal(record(first.a.sessionStorage).token, null)

  const second = createClients()
  await writeSession(second.a, 'old-tab-session', false)
  const secondReservation = await second.a.storage.reserveOperation('localStorage')
  second.a.sessionStorage.failNextRemove = true
  await assert.rejects(
    second.a.storage.writeSession(
      'new-shared-session',
      true,
      secondReservation.revision,
    ),
    /Mock storage removal failed/,
  )
  assert.equal(await second.a.storage.readSession(), null)
  assert.equal(record(second.a.sessionStorage).token, null)
  assert.equal(record(second.localStorage).token, 'new-shared-session')
})

test('G: lock rejection releases queued work and same-token relogin stays protected', async () => {
  const { localStorage, locks, a, b } = createClients()
  const first = await writeSession(a, 'same-token')
  const latest = await b.storage.reserveOperation()
  locks.failNext = true
  await assert.rejects(
    b.storage.writeSession('same-token', true, latest.revision),
    /Mock lock request failed/,
  )
  const second = await a.storage.reserveOperation()
  const replacement = await a.storage.writeSession(
    'same-token',
    true,
    second.revision,
  )
  assert.ok(replacement)
  assert.notEqual(replacement.ownershipId, first.ownershipId)
  assert.equal(record(localStorage).ownershipId, replacement.ownershipId)
})
