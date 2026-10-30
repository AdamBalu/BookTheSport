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

// The emitted rule whose selector list holds `selector` and that declares `variable` (a theme's scheme variables).
export const cssRuleDeclaring = (selector: string, variable: string) =>
  emotionCss()
    .split('}')
    .find((rule) => {
      const selectors = (rule.split('{')[0] ?? '').split(',').map((part) => part.trim())
      return selectors.includes(selector) && rule.includes(variable)
    }) ?? ''
