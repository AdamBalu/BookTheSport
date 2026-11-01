import type { Page } from '@playwright/test'

// What the theme says the color is, through the custom property it must come from.
export const usesToken = (page: Page, selector: string, property: 'color' | 'backgroundColor', token: string) =>
  page
    .locator(selector)
    .first()
    .evaluate(
      (element, { property, token }) => {
        const probe = document.createElement('span')
        probe.style.setProperty(property === 'color' ? 'color' : 'background-color', `var(${token})`)
        element.parentElement?.append(probe)
        const expected = getComputedStyle(probe)[property]
        probe.remove()
        return getComputedStyle(element)[property] === expected
      },
      { property, token },
    )
