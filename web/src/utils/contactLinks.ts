// Centre contacts as links. The address parts are percent-encoded, so "?", "&" or "=" in a stored value can never add
// mail headers (cc, bcc, subject) or a body to the link.
export const mailtoHref = (email: string) => {
  const at = email.lastIndexOf('@')
  if (at <= 0) return `mailto:${encodeURIComponent(email)}`
  return `mailto:${encodeURIComponent(email.slice(0, at))}@${encodeURIComponent(email.slice(at + 1))}`
}

// E.164 from the api; anything but "+" and digits is dropped.
export const telHref = (phone: string) => `tel:${phone.replace(/[^+\d]/gu, '')}`
