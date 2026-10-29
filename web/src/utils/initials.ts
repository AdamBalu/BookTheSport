// "Sportcentrum Jih" → "SJ", "Jana Nováková" → "JN": the first letter of the first two words.
export const initials = (...parts: (string | null | undefined)[]) =>
  parts
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toLocaleUpperCase())
    .join('')
