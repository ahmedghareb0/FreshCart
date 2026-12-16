'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useSyncExternalStore, type ReactNode } from 'react'
import { ErrorMessage } from '../components/common/ErrorMessage'
import { Loading } from '../components/common/Loading'
import { useAuth } from '../context/useAuth'
import {
  getLoginRedirectHref,
  getRequestedPathFromSearch,
} from '../utils/auth-routes'

function subscribeToHashChanges(onChange: () => void) {
  window.addEventListener('hashchange', onChange)
  window.addEventListener('popstate', onChange)
  return () => {
    window.removeEventListener('hashchange', onChange)
    window.removeEventListener('popstate', onChange)
  }
}

function getCurrentHash() {
  return window.location.hash
}

function getServerHash() {
  return ''
}

export function GuestRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth()
  const router = useRouter()

  useEffect(() => {
    if (isAuthenticated) {
      router.replace(getRequestedPathFromSearch(window.location.search) ?? '/')
    }
  }, [isAuthenticated, router])

  if (isLoading || isAuthenticated) {
    return <Loading />
  }
  return children
}

export function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading, status, error, retryVerification } = useAuth()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const hash = useSyncExternalStore(
    subscribeToHashChanges,
    getCurrentHash,
    getServerHash,
  )
  const router = useRouter()
  const query = searchParams.toString()
  const requestedPath = `${pathname}${query ? `?${query}` : ''}${hash}`

  useEffect(() => {
    if (!isLoading && status === 'unauthenticated') {
      const requestedPath = `${window.location.pathname}${window.location.search}${window.location.hash}`
      router.replace(`/login?redirect=${encodeURIComponent(requestedPath)}`)
    }
  }, [isLoading, pathname, router, status])

  if (isLoading || status === 'unauthenticated') {
    return <Loading />
  }
  if (status === 'error') {
    return (
      <section className="auth-verification-error" aria-label="Session verification">
        <ErrorMessage message={error ?? 'Your session could not be verified.'} />
        <button className="button button--outline" type="button" onClick={retryVerification}>
          Retry verification
        </button>
        <Link
          className="auth-text-link"
          href={getLoginRedirectHref(requestedPath)}
        >
          Sign in again
        </Link>
      </section>
    )
  }
  return isAuthenticated ? children : <Loading />
}
