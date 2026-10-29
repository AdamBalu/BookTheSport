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
