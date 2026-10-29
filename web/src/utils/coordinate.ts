// A latitude or longitude typed by hand: "49,1712" (a Czech keyboard) and "49.1712" are the same point.
export const parseCoordinate = (value: string) => {
  const normalised = value.trim().replace(',', '.')
  if (!/^[-+]?\d+(\.\d+)?$/.test(normalised)) return null
  return Number(normalised)
}
