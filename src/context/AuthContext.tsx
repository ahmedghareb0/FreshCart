import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ApiError } from '../services/api'
import {
  AuthStorageOperationInactiveError,
  AUTH_STORAGE_KEY,
  AUTH_OPERATION_REVISION_KEY,
  SESSION_OPERATION_REVISION_KEY,
  authSessionStorage,
  type AuthStorageSnapshot,
  type StoredAuthSession,
} from '../services/auth-session-storage'
import {
  signin as signinRequest,
  signup as signupRequest,
  getVerifiedAuthUser,
  verifyToken,
} from '../services/auth.service'
import { parseAuthSession } from '../services/auth-response'
import type {
  AuthResponse,
  AuthUser,
  SigninRequest,
  SignupRequest,
} from '../types/auth'
import { AuthContext, type AuthContextValue, type AuthStatus } from './auth-context'

let activeAuthProviderId: symbol | null = null

const useCommittedLayoutEffect =
  typeof window === 'undefined' ? useEffect : useLayoutEffect

function isActiveAuthProvider(providerId: symbol): boolean {
  return activeAuthProviderId === providerId
}

function getSessionTokenError(): Error {
  return new Error(
    'The authentication response did not include a usable session token.',
  )
}

function getSessionUserError(): Error {
  return new Error(
    'The authentication response did not include a valid user profile.',
  )
}

function getInactiveProviderError(): Error {
  return new Error('This authentication provider is no longer active.')
}

function getSupersededSessionError(): Error {
  return new Error(
    'Authentication changed in another tab while this request was running. Retry the operation.',
  )
}

function getAuthStorageError(cause: unknown): string {
  return cause instanceof Error
    ? cause.message
    : 'Authentication storage could not be updated safely.'
}

function sameStoredSession(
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>('loading')
  const [token, setToken] = useState<string | null>(null)
  const [user, setUser] = useState<AuthUser | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [verificationAttempt, setVerificationAttempt] = useState(0)
  const [sessionGeneration, setSessionGeneration] = useState(0)
  const [storedSession, setStoredSession] = useState<StoredAuthSession | null>(
    null,
  )
  const storedSessionRef = useRef<StoredAuthSession | null>(null)
  const sessionGenerationRef = useRef(0)
  const generationOwnershipRef = useRef<string | null>(null)
  const authOperationRef = useRef(0)
  const [providerId] = useState(() => Symbol('AuthProvider'))

  useCommittedLayoutEffect(() => {
    activeAuthProviderId = providerId
    return () => {
      if (isActiveAuthProvider(providerId)) {
        activeAuthProviderId = null
      }
    }
  }, [providerId])

  const advanceSessionGeneration = useCallback((ownershipId: string | null) => {
    const nextGeneration = sessionGenerationRef.current + 1
    sessionGenerationRef.current = nextGeneration
    generationOwnershipRef.current = ownershipId
    setSessionGeneration(nextGeneration)
    return nextGeneration
  }, [])

  const beginAuthOperation = useCallback(() => {
    const operationId = authOperationRef.current + 1
    authOperationRef.current = operationId
    return operationId
  }, [])

  const setCurrentStoredSession = useCallback(
    (session: StoredAuthSession | null) => {
      storedSessionRef.current = session
      setStoredSession(session)
    },
    [],
  )

  const isSessionGenerationCurrent = useCallback(
    (generation: number, ownershipId?: string) =>
      isActiveAuthProvider(providerId) &&
      sessionGenerationRef.current === generation &&
      (ownershipId === undefined ||
        (generationOwnershipRef.current === ownershipId &&
          storedSession?.ownershipId === ownershipId)),
    [providerId, storedSession],
  )

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === AUTH_STORAGE_KEY ||
        event.key === AUTH_OPERATION_REVISION_KEY ||
        event.key === SESSION_OPERATION_REVISION_KEY ||
        event.key === null
      ) {
        setVerificationAttempt((attempt) => attempt + 1)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const expectedGeneration = sessionGenerationRef.current
    const expectedAuthOperation = authOperationRef.current
    const isCurrentAttempt = () =>
      !controller.signal.aborted &&
      isActiveAuthProvider(providerId) &&
      sessionGenerationRef.current === expectedGeneration &&
      authOperationRef.current === expectedAuthOperation

    void Promise.resolve().then(async () => {
      let storageSnapshot: AuthStorageSnapshot
      try {
        storageSnapshot = await authSessionStorage.readSnapshot(isCurrentAttempt)
      } catch (cause: unknown) {
        if (!isCurrentAttempt() || cause instanceof AuthStorageOperationInactiveError) {
          return
        }
        advanceSessionGeneration(null)
        setError(getAuthStorageError(cause))
        setStatus('error')
        return
      }

      if (!isCurrentAttempt()) {
        return
      }
      const savedSession = storageSnapshot.session
      if (!savedSession) {
        try {
          const committed =
            await authSessionStorage.runIfOperationRevisionCurrent(
            storageSnapshot.operationRevision,
            () => {
              if (!isCurrentAttempt()) {
                return
              }
              advanceSessionGeneration(null)
              setCurrentStoredSession(null)
              setToken(null)
              setUser(null)
              setError(null)
              setStatus('unauthenticated')
            },
            storageSnapshot.operationLocation,
            isCurrentAttempt,
          )
          if (!committed && isCurrentAttempt()) {
            setVerificationAttempt((attempt) => attempt + 1)
          }
        } catch (cause: unknown) {
          if (isCurrentAttempt()) {
            setError(getAuthStorageError(cause))
            setStatus('error')
          }
        }
        return
      }
      setCurrentStoredSession(savedSession)

      try {
        const response = await verifyToken(savedSession.token, controller.signal)
        if (!isCurrentAttempt()) {
          return
        }
        const verifiedUser = getVerifiedAuthUser(response)
        if (!verifiedUser) {
          const committed = await authSessionStorage.runIfCurrent(
            savedSession,
            () => {
              if (!isCurrentAttempt()) {
                return
              }
              advanceSessionGeneration(savedSession.ownershipId)
              setCurrentStoredSession(savedSession)
              setToken(savedSession.token)
              setUser(null)
              setError(
                'The saved session was not cleared, but the server did not return a valid user profile. Retry verification.',
              )
              setStatus('error')
            },
            isCurrentAttempt,
            storageSnapshot.operationRevision,
          )
          if (!committed && isCurrentAttempt()) {
            setVerificationAttempt((attempt) => attempt + 1)
          }
          return
        }

        const committed = await authSessionStorage.runIfCurrent(
          savedSession,
          () => {
            if (!isCurrentAttempt()) {
              return
            }
            advanceSessionGeneration(savedSession.ownershipId)
            setCurrentStoredSession(savedSession)
            setToken(savedSession.token)
            setUser(verifiedUser)
            setError(null)
            setStatus('authenticated')
          },
          isCurrentAttempt,
          storageSnapshot.operationRevision,
        )
        if (!committed && isCurrentAttempt()) {
          setVerificationAttempt((attempt) => attempt + 1)
        }
      } catch (cause: unknown) {
        if (!isCurrentAttempt()) {
          return
        }
        if (cause instanceof ApiError && cause.status === 401) {
          try {
            const cleared = await authSessionStorage.clearIfOwned(
              savedSession,
              isCurrentAttempt,
              storageSnapshot.operationRevision,
            )
            if (!isCurrentAttempt()) {
              return
            }
            if (!cleared) {
              setVerificationAttempt((attempt) => attempt + 1)
              return
            }
            advanceSessionGeneration(null)
            setCurrentStoredSession(null)
            setToken(null)
            setUser(null)
            setError(null)
            setStatus('unauthenticated')
          } catch (storageError: unknown) {
            if (!isCurrentAttempt()) {
              return
            }
            setError(getAuthStorageError(storageError))
            setStatus('error')
          }
          return
        }

        if (!isCurrentAttempt()) {
          return
        }
        try {
          const committed = await authSessionStorage.runIfCurrent(
            savedSession,
            () => {
              if (!isCurrentAttempt()) {
                return
              }
              advanceSessionGeneration(savedSession.ownershipId)
              setCurrentStoredSession(savedSession)
              setError(
                cause instanceof ApiError
                  ? `Session verification failed (HTTP ${cause.status}). Retry to check your session.`
                  : 'Could not verify the saved session. Check your connection and retry.',
              )
              setToken(savedSession.token)
              setUser(null)
              setStatus('error')
            },
            isCurrentAttempt,
            storageSnapshot.operationRevision,
          )
          if (!committed && isCurrentAttempt()) {
            setVerificationAttempt((attempt) => attempt + 1)
          }
        } catch (storageError: unknown) {
          if (isCurrentAttempt()) {
            setError(getAuthStorageError(storageError))
            setStatus('error')
          }
        }
      }
    })

    return () => controller.abort()
  },   [
    advanceSessionGeneration,
    providerId,
    setCurrentStoredSession,
    verificationAttempt,
  ])

  const login = useCallback(
    async (input: SigninRequest, rememberMe: boolean) => {
      const operationId = beginAuthOperation()
      const isCurrentOperation = () =>
        isActiveAuthProvider(providerId) &&
        authOperationRef.current === operationId
      const reservation = await authSessionStorage.reserveOperation(
        rememberMe ? 'localStorage' : 'sessionStorage',
        isCurrentOperation,
      )
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }

      let response: AuthResponse
      try {
        response = await signinRequest(input)
      } catch (cause: unknown) {
        if (isCurrentOperation()) {
          setVerificationAttempt((attempt) => attempt + 1)
        }
        throw cause
      }
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }
      const session = parseAuthSession(response)
      if (session.kind === 'missing-token' || session.kind === 'invalid-user') {
        const cleared = reservation.previousSession
          ? await authSessionStorage.clearIfOwned(
              reservation.previousSession,
              isCurrentOperation,
              reservation.revision,
            )
          : true
        if (!isCurrentOperation()) {
          throw getInactiveProviderError()
        }
        if (!cleared) {
          throw getSupersededSessionError()
        }
        advanceSessionGeneration(null)
        setCurrentStoredSession(null)
        setToken(null)
        setUser(null)
        setError(null)
        setStatus('unauthenticated')
        throw session.kind === 'missing-token'
          ? getSessionTokenError()
          : getSessionUserError()
      }

      const stored = await authSessionStorage.writeSession(
        session.token,
        rememberMe,
        reservation.revision,
        isCurrentOperation,
        (committedSession) => {
          advanceSessionGeneration(committedSession.ownershipId)
          setCurrentStoredSession(committedSession)
          setToken(session.token)
          setUser(session.user)
          setError(null)
          setStatus('authenticated')
        },
      )
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }
      if (!stored) {
        throw getSupersededSessionError()
      }
    },
    [
      advanceSessionGeneration,
      beginAuthOperation,
      providerId,
      setCurrentStoredSession,
    ],
  )

  const register = useCallback(
    async (input: SignupRequest) => {
      const operationId = beginAuthOperation()
      const isCurrentOperation = () =>
        isActiveAuthProvider(providerId) &&
        authOperationRef.current === operationId
      const reservation = await authSessionStorage.reserveOperation(
        'localStorage',
        isCurrentOperation,
      )
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }

      let response: AuthResponse
      try {
        response = await signupRequest(input)
      } catch (cause: unknown) {
        if (isCurrentOperation()) {
          setVerificationAttempt((attempt) => attempt + 1)
        }
        throw cause
      }
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }
      const session = parseAuthSession(response)
      if (session.kind === 'missing-token' || session.kind === 'invalid-user') {
        const cleared = reservation.previousSession
          ? await authSessionStorage.clearIfOwned(
              reservation.previousSession,
              isCurrentOperation,
              reservation.revision,
            )
          : true
        if (!isCurrentOperation()) {
          throw getInactiveProviderError()
        }
        if (!cleared) {
          throw getSupersededSessionError()
        }
        advanceSessionGeneration(null)
        setCurrentStoredSession(null)
        setToken(null)
        setUser(null)
        setError(null)
        setStatus('unauthenticated')
        if (session.kind === 'invalid-user') {
          throw getSessionUserError()
        }
        return false
      }

      const stored = await authSessionStorage.writeSession(
        session.token,
        true,
        reservation.revision,
        isCurrentOperation,
        (committedSession) => {
          advanceSessionGeneration(committedSession.ownershipId)
          setCurrentStoredSession(committedSession)
          setToken(session.token)
          setUser(session.user)
          setError(null)
          setStatus('authenticated')
        },
      )
      if (!isCurrentOperation()) {
        throw getInactiveProviderError()
      }
      if (!stored) {
        throw getSupersededSessionError()
      }
      return true
    },
    [
      advanceSessionGeneration,
      beginAuthOperation,
      providerId,
      setCurrentStoredSession,
    ],
  )

  const logout = useCallback(() => {
    if (!isActiveAuthProvider(providerId)) {
      return
    }

    if (!sameStoredSession(storedSession, storedSessionRef.current)) {
      return
    }
    const expectedSession = storedSession
    const operationId = beginAuthOperation()
    const isCurrentOperation = () =>
      isActiveAuthProvider(providerId) &&
      authOperationRef.current === operationId

    advanceSessionGeneration(null)
    setCurrentStoredSession(null)
    setToken(null)
    setUser(null)
    setError(null)
    setStatus('loading')

    void authSessionStorage
      .logoutAndInvalidate(expectedSession, isCurrentOperation)
      .then((cleared) => {
        if (!isCurrentOperation()) {
          return
        }
        if (!cleared) {
          setVerificationAttempt((attempt) => attempt + 1)
          return
        }
        setStatus('unauthenticated')
      })
      .catch((cause: unknown) => {
        if (!isCurrentOperation()) {
          return
        }
        setError(getAuthStorageError(cause))
        setStatus('error')
      })
  }, [
    advanceSessionGeneration,
    beginAuthOperation,
    providerId,
    setCurrentStoredSession,
    storedSession,
  ])

  const retryVerification = useCallback(() => {
    setVerificationAttempt((attempt) => attempt + 1)
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      userId: user?._id ?? null,
      token,
      sessionOwnershipId: storedSession?.ownershipId ?? null,
      sessionStorageRevision: storedSession?.revision ?? null,
      sessionGeneration,
      isSessionGenerationCurrent,
      isAuthenticated: status === 'authenticated',
      isLoading: status === 'loading',
      status,
      error,
      login,
      register,
      logout,
      retryVerification,
    }),
    [
      user,
      token,
      storedSession,
      sessionGeneration,
      isSessionGenerationCurrent,
      status,
      error,
      login,
      register,
      logout,
      retryVerification,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
