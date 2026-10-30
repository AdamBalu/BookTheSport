// jsdom has no layout: answer media queries as a phone (no min-width query matches) or a desktop (all of them do).
export const mockViewport = (viewport: 'phone' | 'desktop', { reducedMotion = false } = {}) => {
  const base = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    Object.assign(base(query), {
      matches: query.includes('prefers-reduced-motion') ? reducedMotion : viewport === 'desktop',
    }),
  )
}

export const emotionCss = () =>
  Array.from(document.querySelectorAll('style'))
    .map((style) => style.textContent)
    .join('\n')

const styleRules = (rules: CSSRuleList): CSSStyleRule[] =>
  Array.from(rules).flatMap((rule) => {
    if (rule instanceof CSSStyleRule) return [rule]
    return rule instanceof CSSGroupingRule ? styleRules(rule.cssRules) : []
  })

// Every parsed style rule, also those nested in @media and the other grouping rules.
const allStyleRules = () => Array.from(document.styleSheets).flatMap((sheet) => styleRules(sheet.cssRules))

// `property:value` pairs the way emotion writes them, so assertions read like the source CSS.
const declarations = (rule: CSSStyleRule) =>
  Array.from(rule.style, (property) => `${property}:${rule.style.getPropertyValue(property)}`).join(';')

const selectors = (rule: CSSStyleRule) => rule.selectorText.split(',').map((part) => part.trim())

// The emitted rule whose selector list holds `selector` and that declares `variable` (a theme's scheme variables).
export const cssRuleDeclaring = (selector: string, variable: string) => {
  const rule = allStyleRules().find(
    (candidate) => selectors(candidate).includes(selector) && candidate.style.getPropertyValue(variable) !== '',
  )
  return rule ? declarations(rule) : ''
}

const matches = (element: Element, selector: string) => {
  try {
    return element.matches(selector)
  } catch {
    return false
  }
}

// The declarations of every rule that applies to `element` (media conditions aside), in sheet order.
export const declarationsFor = (element: Element) =>
  allStyleRules()
    .filter((rule) => selectors(rule).some((selector) => matches(element, selector)))
    .map(declarations)
    .join(';')
