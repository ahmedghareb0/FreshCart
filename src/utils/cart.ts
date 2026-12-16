export function isValidCartQuantity(count: number): boolean {
  return Number.isSafeInteger(count) && count >= 1
}

export function canIncreaseCartQuantity(
  currentCount: number,
  availableQuantity: number,
): boolean {
  return isValidCartQuantity(currentCount) &&
    Number.isFinite(availableQuantity) &&
    currentCount + 1 <= availableQuantity
}

export function canSetCartQuantity(
  nextCount: number,
  currentCount: number,
  availableQuantity: number,
): boolean {
  if (!isValidCartQuantity(nextCount) || !isValidCartQuantity(currentCount)) {
    return false
  }
  if (nextCount < currentCount) {
    return true
  }
  return Number.isFinite(availableQuantity) &&
    availableQuantity >= 0 &&
    nextCount <= availableQuantity
}

export function canUpdateCartQuantity(
  item:
    | { count: number; product: { quantity: number } }
    | null
    | undefined,
  nextCount: number,
): boolean {
  return item !== null &&
    item !== undefined &&
    canSetCartQuantity(nextCount, item.count, item.product.quantity)
}
