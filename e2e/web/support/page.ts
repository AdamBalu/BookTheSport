import { expect, type Locator, type Page } from '@playwright/test'

// Page checks shared by the specs: dialogs (XC-19), theme variables (TEN-1), touch targets and horizontal scroll
// (CLAUDE.md "FE visual fidelity" 8, XC-24).

const MIN_TARGET = 44

// Collects every alert/confirm the page opens (centre text must never run); dismisses it.
export const failOnDialog = (page: Page) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  return dialogs
}

// A custom property as resolved on <html> (MUI cssVariables: `--mui-*`; Keycloak theme: `--bts-*`).
export const cssVar = (page: Page, name: string) =>
  page.evaluate((v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim(), name)

// Types over a number cell that shows its unit at rest ("24 h"). A cell drops the unit when it takes focus, which keeps
// a Tab's select-all (numberInput.ts) but not fill()'s, whose programmatic focus comes after its select: "48" would land
// behind the old value. Focused first, fill() replaces the bare number, as a person typing after a Tab does.
export const retypeNumberCell = async (cell: Locator, value: string) => {
  await cell.focus()
  await cell.fill(value)
}

// The shell plays a 200 ms entrance on arrival (design language §5.3): a position read during it is not where the page
// stands. Waits for every animation that ends; a looping one, such as a skeleton's, never would.
export const pageSettled = (page: Page) =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ).then(() => undefined),
  )

export const expectMinTarget = async (locator: Locator) => {
  // A menu or a dialog scales in: its target is measured where it stands, not on the way there.
  await pageSettled(locator.page())
  const box = await locator.boundingBox()
  expect(box, 'element is rendered').not.toBeNull()
  // Sub-pixel layout (entry animations, fractional spacing) may report 43.99998 for a 44 px box.
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
  expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
}

export const expectNoHorizontalScroll = async (page: Page) => {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0)
}

// "#RRGGBB" as the rgb() a computed style reports.
export const hexToRgb = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return `rgb(${String(r)}, ${String(g)}, ${String(b)})`
}
