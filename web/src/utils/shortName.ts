// "Martin S." (mockup screen-admin-staff); without both names the fallback (the e-mail) stands in.
export const shortName = (firstName: string | null, lastName: string | null, fallback: string) =>
  firstName && lastName ? `${firstName} ${lastName.charAt(0)}.` : fallback

const NO_BREAK_SPACE = ' '

// "Petra K." for a staff member's full name (mockup screen-reception-customer-card, kept on one line); a single word
// stays as it is.
export const shortStaffName = (name: string) => {
  const words = name.trim().split(/\s+/)
  const last = words.at(-1)
  return words.length > 1 && last ? `${words.slice(0, -1).join(' ')}${NO_BREAK_SPACE}${last.charAt(0)}.` : name
}
