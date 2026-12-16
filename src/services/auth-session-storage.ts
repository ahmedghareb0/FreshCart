export const AUTH_STORAGE_KEY = 'freshcart-auth-token'
export const AUTH_OPERATION_REVISION_KEY = 'freshcart-auth-operation-revision'
export const SESSION_OPERATION_REVISION_KEY = 'freshcart-session-operation-revision'
export const AUTH_STORAGE_LOCK_NAME = 'freshcart-auth-storage'

const RECORD_KIND = 'freshcart-auth-session'

export type AuthStorageLocation = 'localStorage' | 'sessionStorage'

export type StoredAuthSession = {
  token: string
  ownershipId: string
  revision: string
  location: AuthStorageLocation
}

type AuthStorageRecord = {
  kind: typeof RECORD_KIND
  version: 1
  token: string | null
  ownershipId: string | null
  revision: string
  location: AuthStorageLocation
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

type LockManagerLike = {
  request<T>(
    name: string,
    options: LockOptions,
    callback: () => Promise<T>,
  ): Promise<T>
}

export type AuthStorageEnvironment = {
  localStorage: StorageLike
  sessionStorage: StorageLike
  locks?: LockManagerLike
}

export type AuthStorageSnapshot = {
  session: StoredAuthSession | null
  operationRevision: string | null
  operationLocation: AuthStorageLocation
}

export type AuthOperationReservation = {
  revision: string
  location: AuthStorageLocation
  previousSession: StoredAuthSession | null
}

type ReadStorageValue = { record: AuthStorageRecord | null }

export class AuthStorageCoordinationUnavailableError extends Error {
  constructor() {
    super(
      "Secure cross-tab authentication storage coordination is unavailable. Sign-in, session restore, and logout are disabled to avoid changing another tab's session.",
    )
    this.name = 'AuthStorageCoordinationUnavailableError'
  }
}

export class AuthStorageDataError extends Error {
  constructor() {
    super('Authentication data in browser storage is invalid.')
    this.name = 'AuthStorageDataError'
  }
}

export class AuthStorageOperationInactiveError extends Error {
  constructor() {
    super('The authentication operation is no longer active.')
    this.name = 'AuthStorageOperationInactiveError'
  }
}

export class AuthSessionStorage {
  private readonly getEnvironment: () => AuthStorageEnvironment
  private readonly createId: () => string

  constructor(
    getEnvironment: () => AuthStorageEnvironment,
    createId: () => string = createSecureId,
  ) {
    this.getEnvironment = getEnvironment
    this.createId = createId
  }

  reserveOperation(
    location: AuthStorageLocation = 'localStorage',
    isAuthorized: () => boolean = () => true,
  ): Promise<AuthOperationReservation> {
    // Login/register reserve before the API call; only the latest reservation per store may commit.
    return this.withLock(async (environment) => {
      const previousSession = this.readSnapshotUnderLock(
        environment,
        isAuthorized,
      ).session
      this.assertAuthorized(isAuthorized)
      const revision = this.createId()
      getOperationStorage(environment, location).setItem(
        getOperationRevisionKey(location),
        revision,
      )
      return { revision, location, previousSession }
    }, isAuthorized)
  }

  readSession(
    isAuthorized: () => boolean = () => true,
  ): Promise<StoredAuthSession | null> {
    return this.readSnapshot(isAuthorized).then((snapshot) => snapshot.session)
  }

  readSnapshot(
    isAuthorized: () => boolean = () => true,
  ): Promise<AuthStorageSnapshot> {
    return this.withLock((environment) =>
      Promise.resolve(
        this.readSnapshotUnderLock(environment, isAuthorized),
      ),
    isAuthorized)
  }

  writeSession(
    token: string,
    rememberMe: boolean,
    reservedRevision: string,
    isAuthorized: () => boolean = () => true,
    onCommitted?: (session: StoredAuthSession) => void,
  ): Promise<StoredAuthSession | null> {
    return this.withLock(async (environment) => {
      const location = rememberMe ? 'localStorage' : 'sessionStorage'
      const currentRevision = readOperationRevision(environment, location)
      this.assertAuthorized(isAuthorized)
      if (currentRevision !== reservedRevision) {
        return null
      }

      const session: StoredAuthSession = {
        token,
        ownershipId: this.createId(),
        revision: reservedRevision,
        location: rememberMe ? 'localStorage' : 'sessionStorage',
      }
      if (rememberMe) {
        const tabRevision =
          readOperationRevision(environment, 'sessionStorage') ??
          this.createId()
        environment.sessionStorage.setItem(
          AUTH_STORAGE_KEY,
          serializeRecord(tombstoneRecord(tabRevision, 'sessionStorage')),
        )
        this.assertAuthorized(isAuthorized)
        environment.localStorage.setItem(
          AUTH_STORAGE_KEY,
          serializeRecord(sessionRecord(session)),
        )
        this.assertAuthorized(isAuthorized)
        environment.sessionStorage.removeItem(AUTH_STORAGE_KEY)
      } else {
        environment.sessionStorage.setItem(
          AUTH_STORAGE_KEY,
          serializeRecord(sessionRecord(session)),
        )
      }
      this.assertAuthorized(isAuthorized)
      onCommitted?.(session)
      return session
    }, isAuthorized)
  }

  isCurrent(
    session: StoredAuthSession,
    isAuthorized: () => boolean = () => true,
  ): Promise<boolean> {
    return this.withLock(async (environment) => {
      const snapshot = this.readSnapshotUnderLock(environment, isAuthorized)
      this.assertAuthorized(isAuthorized)
      return sameSession(snapshot.session, session)
    }, isAuthorized)
  }

  runIfCurrent(
    session: StoredAuthSession,
    operation: () => void,
    isAuthorized: () => boolean = () => true,
    expectedOperationRevision?: string | null,
  ): Promise<boolean> {
    return this.withLock(async (environment) => {
      const snapshot = this.readSnapshotUnderLock(environment, isAuthorized)
      this.assertAuthorized(isAuthorized)
      if (
        !sameSession(snapshot.session, session) ||
        (expectedOperationRevision !== undefined &&
          snapshot.operationRevision !== expectedOperationRevision)
      ) {
        return false
      }
      operation()
      return true
    }, isAuthorized)
  }

  runIfOperationRevisionCurrent(
    revision: string | null,
    operation: () => void,
    location: AuthStorageLocation = 'sessionStorage',
    isAuthorized: () => boolean = () => true,
  ): Promise<boolean> {
    return this.withLock(async (environment) => {
      const currentRevision = readOperationRevision(environment, location)
      this.assertAuthorized(isAuthorized)
      if (currentRevision !== revision) {
        return false
      }
      operation()
      return true
    }, isAuthorized)
  }

  clearIfOwned(
    session: StoredAuthSession,
    isAuthorized: () => boolean = () => true,
    expectedOperationRevision?: string | null,
  ): Promise<boolean> {
    return this.withLock(async (environment) => {
      const snapshot = this.readSnapshotUnderLock(environment, isAuthorized)
      this.assertAuthorized(isAuthorized)
      if (
        !sameSession(snapshot.session, session) ||
        (expectedOperationRevision !== undefined &&
          snapshot.operationRevision !== expectedOperationRevision)
      ) {
        return false
      }

      if (session.location === 'localStorage') {
        environment.localStorage.removeItem(AUTH_STORAGE_KEY)
      } else {
        environment.sessionStorage.setItem(
          AUTH_STORAGE_KEY,
          serializeRecord(tombstoneRecord(this.createId(), 'sessionStorage')),
        )
      }
      return true
    }, isAuthorized)
  }

  logoutAndInvalidate(
    expectedSession: StoredAuthSession | null,
    isAuthorized: () => boolean = () => true,
  ): Promise<boolean> {
    return this.withLock(async (environment) => {
      const snapshot = this.readSnapshotUnderLock(environment, isAuthorized)
      this.assertAuthorized(isAuthorized)
      const revision = this.createId()
      const tabRevision = this.createId()
      environment.localStorage.setItem(
        AUTH_OPERATION_REVISION_KEY,
        revision,
      )
      environment.sessionStorage.setItem(
        SESSION_OPERATION_REVISION_KEY,
        tabRevision,
      )
      this.assertAuthorized(isAuthorized)
      if (!sameSession(snapshot.session, expectedSession)) {
        return false
      }
      if (expectedSession?.location === 'localStorage') {
        environment.localStorage.removeItem(AUTH_STORAGE_KEY)
      } else {
        environment.sessionStorage.setItem(
          AUTH_STORAGE_KEY,
          serializeRecord(tombstoneRecord(tabRevision, 'sessionStorage')),
        )
      }
      return true
    }, isAuthorized)
  }

  private withLock<T>(
    operation: (environment: AuthStorageEnvironment) => T | Promise<T>,
    isAuthorized: () => boolean,
  ): Promise<T> {
    return Promise.resolve().then(() => {
      const environment = this.getEnvironment()
      const locks = environment.locks
      if (!locks?.request) {
        throw new AuthStorageCoordinationUnavailableError()
      }
      return locks.request<T>(
        AUTH_STORAGE_LOCK_NAME,
        { mode: 'exclusive' },
        async (): Promise<T> => {
          this.assertAuthorized(isAuthorized)
          return await operation(environment)
        },
      )
    })
  }

  private assertAuthorized(isAuthorized: () => boolean): void {
    if (!isAuthorized()) {
      throw new AuthStorageOperationInactiveError()
    }
  }

  private readSnapshotUnderLock(
    environment: AuthStorageEnvironment,
    isAuthorized: () => boolean,
  ): AuthStorageSnapshot {
    const tabValue = readRecord(
      environment.sessionStorage,
      'sessionStorage',
      isAuthorized,
      this.createId,
    )
    if (tabValue.record) {
      const operationRevision = readOperationRevision(
        environment,
        'sessionStorage',
      )
      return {
        session: tabValue.record.token
          ? recordToSession(tabValue.record)
          : null,
        operationRevision,
        operationLocation: 'sessionStorage',
      }
    }

    const sharedValue = readRecord(
      environment.localStorage,
      'localStorage',
      isAuthorized,
      this.createId,
    )
    const operationLocation = sharedValue.record
      ? 'localStorage'
      : 'sessionStorage'
    return {
      session: sharedValue.record?.token
        ? recordToSession(sharedValue.record)
        : null,
      operationRevision: readOperationRevision(environment, operationLocation),
      operationLocation,
    }
  }
}

export const authSessionStorage = new AuthSessionStorage(() => {
  if (typeof window === 'undefined') {
    throw new AuthStorageCoordinationUnavailableError()
  }
  return {
    localStorage: window.localStorage,
    sessionStorage: window.sessionStorage,
    locks: window.navigator.locks,
  }
})

function createSecureId(): string {
  if (typeof crypto === 'undefined') {
    throw new AuthStorageCoordinationUnavailableError()
  }
  if (crypto.randomUUID) {
    return crypto.randomUUID()
  }
  if (!crypto.getRandomValues) {
    throw new AuthStorageCoordinationUnavailableError()
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

function readRecord(
  storage: StorageLike,
  location: AuthStorageLocation,
  isAuthorized: () => boolean,
  createId: () => string,
): ReadStorageValue {
  const raw = storage.getItem(AUTH_STORAGE_KEY)
  if (raw === null) {
    return { record: null }
  }

  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    if (raw.startsWith('{') || raw.startsWith('"')) {
      throw new AuthStorageDataError()
    }
    const record = createSessionRecord(raw, location, createId)
    if (!isAuthorized()) {
      throw new AuthStorageOperationInactiveError()
    }
    storage.setItem(AUTH_STORAGE_KEY, serializeRecord(record))
    return { record }
  }

  if (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    value.kind === RECORD_KIND &&
    'version' in value &&
    value.version === 1 &&
    'token' in value &&
    (typeof value.token === 'string' || value.token === null) &&
    'ownershipId' in value &&
    (typeof value.ownershipId === 'string' || value.ownershipId === null) &&
    'revision' in value &&
    typeof value.revision === 'string' &&
    value.revision.length > 0 &&
    (!('location' in value) || value.location === location) &&
    (value.token === null ||
      (typeof value.token === 'string' &&
        value.token.length > 0 &&
        typeof value.ownershipId === 'string' &&
        value.ownershipId.length > 0))
  ) {
    const record = {
      ...(value as Omit<AuthStorageRecord, 'location'> & {
        location?: AuthStorageLocation
      }),
      location,
    }
    if (!('location' in value)) {
      if (!isAuthorized()) {
        throw new AuthStorageOperationInactiveError()
      }
      storage.setItem(AUTH_STORAGE_KEY, serializeRecord(record))
    }
    return { record }
  }
  if (raw.startsWith('{') || raw.startsWith('"')) {
    throw new AuthStorageDataError()
  }

  const record = createSessionRecord(raw, location, createId)
  if (!isAuthorized()) {
    throw new AuthStorageOperationInactiveError()
  }
  storage.setItem(AUTH_STORAGE_KEY, serializeRecord(record))
  return { record }
}

function createSessionRecord(
  token: string,
  location: AuthStorageLocation,
  createId: () => string,
): AuthStorageRecord {
  return {
    kind: RECORD_KIND,
    version: 1,
    token,
    ownershipId: createId(),
    revision: createId(),
    location,
  }
}

function sessionRecord(session: StoredAuthSession): AuthStorageRecord {
  return {
    kind: RECORD_KIND,
    version: 1,
    token: session.token,
    ownershipId: session.ownershipId,
    revision: session.revision,
    location: session.location,
  }
}

function tombstoneRecord(
  revision: string,
  location: AuthStorageLocation,
): AuthStorageRecord {
  return {
    kind: RECORD_KIND,
    version: 1,
    token: null,
    ownershipId: null,
    revision,
    location,
  }
}

function recordToSession(record: AuthStorageRecord): StoredAuthSession {
  if (!record.token || !record.ownershipId) {
    throw new AuthStorageDataError()
  }
  return {
    token: record.token,
    ownershipId: record.ownershipId,
    revision: record.revision,
    location: record.location,
  }
}

function getOperationStorage(
  environment: AuthStorageEnvironment,
  location: AuthStorageLocation,
): StorageLike {
  return location === 'localStorage'
    ? environment.localStorage
    : environment.sessionStorage
}

function getOperationRevisionKey(
  location: AuthStorageLocation,
): string {
  return location === 'localStorage'
    ? AUTH_OPERATION_REVISION_KEY
    : SESSION_OPERATION_REVISION_KEY
}

function readOperationRevision(
  environment: AuthStorageEnvironment,
  location: AuthStorageLocation,
): string | null {
  const revision = getOperationStorage(environment, location).getItem(
    getOperationRevisionKey(location),
  )
  if (revision !== null && !revision) {
    throw new AuthStorageDataError()
  }
  return revision
}

function sameSession(
  first: StoredAuthSession | null,
  second: StoredAuthSession | null,
): boolean {
  return first === null || second === null
    ? first === second
    : first.token === second.token &&
      first.ownershipId === second.ownershipId &&
      first.revision === second.revision &&
      first.location === second.location
}

function serializeRecord(record: AuthStorageRecord): string {
  return JSON.stringify(record)
}
