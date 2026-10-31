/** Markup that has been through {@link html}: the only value `html` does not escape. */
class SafeHtml {
  constructor(readonly value: string) {}
}

type HtmlValue = SafeHtml | string | number | readonly SafeHtml[]

const ENTITIES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)

const piece = (value: HtmlValue): string => {
  if (value instanceof SafeHtml) return value.value
  if (typeof value === 'string' || typeof value === 'number') return escapeHtml(String(value))
  return value.map((nested) => nested.value).join('')
}

/**
 * XC-19 (notifications design §2.5): every interpolation is escaped, whatever a centre typed. Only this template's own
 * output passes through as it is. Pure (depcruise `mail-layout-pure`).
 */
export const html = (strings: TemplateStringsArray, ...values: readonly HtmlValue[]): SafeHtml =>
  new SafeHtml(strings.reduce((markup, text, index) => markup + piece(values[index - 1] ?? '') + text))
