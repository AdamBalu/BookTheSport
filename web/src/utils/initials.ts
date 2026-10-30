// "Sportcentrum Jih" → "SJ", "Jana Nováková" → "JN": the first letter of the first two words.
export const initials = (...parts: (string | null | undefined)[]) =>
  parts
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toLocaleUpperCase())
    .join('')

// A person's initials; without both names the first letter of the e-mail stands in.
export const personInitials = (firstName: string | null, lastName: string | null, email: string) =>
  firstName && lastName ? initials(firstName, lastName) : email.charAt(0).toLocaleUpperCase()
