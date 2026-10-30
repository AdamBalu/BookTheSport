import { useState } from 'react'

// The latest non-null value, kept while the value goes back to null (a dialog's subject during its close animation).
export const useLastNonNull = <T>(value: T | null) => {
  const [last, setLast] = useState(value)
  if (value !== null && value !== last) setLast(value)
  return value ?? last
}
