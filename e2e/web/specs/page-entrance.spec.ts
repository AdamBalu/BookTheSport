import { expect, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { centreUrl } from '../support/stack.ts'

// The one page entrance (docs/design-language.md §5.3): what it leaves behind, and that nothing waits for it.
const CUSTOMER = 'test-customer'
const url = (path: string) => centreUrl('jih', path)
const main = '[role="main"], main'

test.beforeEach(async ({ page }) => {
  await signInCustomerAt(page, CUSTOMER, url('/credit'))
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
})

test('an arrival runs its animations to the end and leaves no transform or copy behind', async ({ page }) => {
  await page.goto(url('/bookings'))
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
  await expect
    .poll(() =>
      page.evaluate(
        (selector) =>
          document
            .querySelector(selector)
            ?.getAnimations({ subtree: true })
            .filter((animation) => animation instanceof Animation && !(animation instanceof CSSAnimation)).length,
        main,
      ),
    )
    .toBe(0)
  const leftover = await page.evaluate((selector) => {
    // The page's blocks, the levels the entrance moves; a chevron deeper in may rotate for its own reasons.
    const root = document.querySelector(selector)
    const boxes = root ? [...root.querySelectorAll(':scope > *, :scope > * > *, :scope > * > * > *')] : []
    return {
      copies: boxes.filter((box) => box.hasAttribute('data-leaving')).length,
      transforms: boxes.filter(
        (box) => box.getBoundingClientRect().height > 0 && getComputedStyle(box).transform !== 'none',
      ).length,
    }
  }, main)
  expect(leftover.copies).toBe(0)
  expect(leftover.transforms).toBe(0)
})

test('content takes a tap from the first frame of its entrance', async ({ page }) => {
  await page.goto(url('/bookings'))
  const scope = page.getByRole('radio', { name: 'Proběhlé' }).or(page.getByRole('button', { name: 'Proběhlé' }))
  await scope.first().click({ timeout: 5000, force: true })
  await expect(page).toHaveURL(/scope=past/)
})

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' })

  test('nothing animates on arrival', async ({ page }) => {
    await page.goto(url('/bookings'))
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
    const running = await page.evaluate(
      (selector) =>
        document
          .querySelector(selector)
          ?.getAnimations({ subtree: true })
          .filter((animation) => !(animation instanceof CSSAnimation)).length ?? 0,
      main,
    )
    expect(running).toBe(0)
  })
})
