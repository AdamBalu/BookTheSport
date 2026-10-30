// A whole-text matcher that also matches the non-breaking spaces Intl puts into amounts ("CZK 300", "300 Kč").
export const exactly = (text: string) =>
  new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s/g, '\\s')}$`)
