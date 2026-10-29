import type { PublicAddressDto } from 'src/api/model'

const joined = (parts: (string | null)[], separator: string) =>
  parts.filter((part): part is string => part !== null).join(separator)

// "Jižní 1234/5" over "639 00 Brno · parkování zdarma"; without a street the town leads.
export const addressLines = ({ street, postalCode, city, note }: PublicAddressDto) => {
  const town = joined([postalCode, city], ' ') || null
  if (street) return { title: street, caption: joined([town, note], ' · ') || null }
  return town ? { title: town, caption: note } : { title: note, caption: null }
}
