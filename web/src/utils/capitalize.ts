// The text with its first letter upper-cased the way `locale` writes it (a month, a weekday, a surface name).
export const capitalize = (text: string, locale?: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)
