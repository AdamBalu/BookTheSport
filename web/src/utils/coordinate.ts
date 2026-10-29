const MAX_DECIMALS = 7

// A latitude or longitude typed by hand: "49,1712" (a Czech keyboard) and "49.1712" are the same point.
export const parseCoordinate = (value: string) => {
  const normalised = value.trim().replace(',', '.')
  if (!/^[-+]?\d+(\.\d+)?$/.test(normalised)) return null
  return Number(normalised)
}

// Plain decimals for the input, never exponent notation (1e-7), at most 7 decimals (about a centimetre).
export const formatCoordinate = (value: number) => {
  const fixed = value.toFixed(MAX_DECIMALS).replace(/\.?0+$/, '')
  return fixed === '-0' ? '0' : fixed
}
