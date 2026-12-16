export function getRequestedPath(state: unknown): string | null {
  if (typeof state !== 'object' || state === null || !('from' in state)) {
    return null
  }
  const from = state.from
  if (typeof from !== 'object' || from === null || !('pathname' in from)) {
    return null
  }
  const pathname = from.pathname
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//')) {
    return null
  }
  const search = 'search' in from && typeof from.search === 'string' ? from.search : ''
  const hash = 'hash' in from && typeof from.hash === 'string' ? from.hash : ''
  return `${pathname}${search}${hash}`
}

function getSafeInternalPath(requestedPath: string | null): string | null {
  const containsControlCharacter = requestedPath
    ? [...requestedPath].some((character) => {
        const code = character.charCodeAt(0)
        return code < 32 || code === 127
      })
    : false
  if (
    !requestedPath ||
    !requestedPath.startsWith('/') ||
    requestedPath.startsWith('//') ||
    requestedPath.includes('\\') ||
    containsControlCharacter
  ) {
    return null
  }
  return requestedPath
}

export function getRequestedPathFromSearch(search: string): string | null {
  return getSafeInternalPath(new URLSearchParams(search).get('redirect'))
}

export function getLoginRedirectHref(destination: string): string {
  const safeDestination = getSafeInternalPath(destination) ?? '/'
  return `/login?redirect=${encodeURIComponent(safeDestination)}`
}
