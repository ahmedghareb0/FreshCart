export function parsePositiveInteger(
  value: string | null,
  fallback: number,
): number {
  if (value === null || !/^\d+$/.test(value)) {
    return fallback
  }

  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function isCatalogId(value: string | undefined): value is string {
  return typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
}
