const GROUPED = /^(\+42[01])(\d{3})(\d{3})(\d{3})$/

// E.164 from the api, shown the way Czech and Slovak numbers are written: "+420 604 123 456". Others stay as stored.
export const formatPhone = (phone: string) => {
  const match = GROUPED.exec(phone)
  return match ? match.slice(1).join(' ') : phone
}
