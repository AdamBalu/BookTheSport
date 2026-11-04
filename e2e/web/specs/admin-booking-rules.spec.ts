import { expect, type Page, test } from '@playwright/test'

import { type CentreClient, centreClient } from '../support/catalogue.ts'
import { expectMinTarget, retypeNumberCell } from '../support/page.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// Booking rules (spec §4.5 BKG-4, BKG-7; design §5.5, §18.2; plan notes T10 autosave AS1–AS5 and court limit G44/G45)
// as the jih centre admin on the real stack: a field saves on its own commit and shows the check, and the court-limit
// card's default stepper and group dialog. Seed values: hold 15 min, court limit 2 with Členové 4 and Studenti 3. The
// spec puts every value it changed back through the page and, if a step failed, through the api.

const ADMIN = 'test-centre-admin'

type Rules = { holdMinutes: number; courtLimit: { centre: number; groups: { groupId: string; limit: number }[] } }

const rulesOf = (admin: CentreClient) => admin.json<Rules>('GET', '/booking/rules', 200)

// The saving field's "Uloženo" live status (components/fieldSave).
const expectSaved = (page: Page) =>
  expect(page.getByRole('status').filter({ hasText: 'Uloženo' }).first()).toBeAttached()

const restore = async (admin: CentreClient, before: Rules) => {
  const now = await admin.json<Record<string, unknown> & Rules>('GET', '/booking/rules', 200)
  if (now.holdMinutes === before.holdMinutes && now.courtLimit.centre === before.courtLimit.centre) return
  const {
    currency: _c,
    payLater,
    cancellation,
    ...rest
  } = now as Record<string, never> &
    Rules & {
      payLater: { trustedProfileCount: number }
      cancellation: { policyId: string; refundTargets: string[] }
    }
  const { trustedProfileCount: _t, ...payLaterBody } = payLater
  const { policyId: _p, refundTargets: _r, ...cancellationBody } = cancellation
  await admin.json('PUT', '/booking/rules', 200, {
    ...rest,
    payLater: payLaterBody,
    cancellation: cancellationBody,
    holdMinutes: before.holdMinutes,
    courtLimit: before.courtLimit,
  })
}

test('one field saves on its own with the check, and the court-limit card saves its default (AS1–AS5, §18.2)', async ({
  page,
  request,
}) => {
  await page.goto(centreUrl('jih', '/admin/booking-rules'))
  await signInStaff(page, ADMIN)
  await expect(page.getByRole('heading', { name: 'Pravidla rezervací' })).toBeVisible()
  const admin = await centreClient(request, ADMIN)
  const before = await rulesOf(admin)
  try {
    // No whole-form save: autosave per field.
    await expect(page.getByRole('button', { name: 'Uložit změny' })).toHaveCount(0)
    // The hold time and the court limit are seldom changed: they wait in "Další pravidla" (plan §3).
    const more = page.getByRole('button', { name: 'Další pravidla' })
    if ((await more.getAttribute('aria-expanded')) !== 'true') await more.click()

    const hold = page.getByRole('textbox', { name: 'Doba držení' })
    await expect(hold).toHaveValue(`${String(before.holdMinutes)} min`)
    await retypeNumberCell(hold, String(before.holdMinutes + 1))
    await hold.press('Enter')
    await expectSaved(page)
    await expect.poll(async () => (await rulesOf(admin)).holdMinutes).toBe(before.holdMinutes + 1)
    await expect(hold).toHaveValue(`${String(before.holdMinutes + 1)} min`)
    await retypeNumberCell(hold, String(before.holdMinutes))
    await hold.press('Enter')
    await expect.poll(async () => (await rulesOf(admin)).holdMinutes).toBe(before.holdMinutes)

    // Court limit: the default stepper saves on each press; the groups show as badges.
    await expect(page.getByText('Více kurtů najednou')).toBeVisible()
    await expect(page.getByText('Členové 4')).toBeVisible()
    await expect(page.getByText('Studenti 3')).toBeVisible()
    const stepper = page.getByRole('group', { name: 'Kurtů najednou' })
    await expect(stepper).toContainText(String(before.courtLimit.centre))
    const fewer = page.getByRole('button', { name: 'Méně · Kurtů najednou' })
    await expectMinTarget(fewer)
    await fewer.click()
    await expect.poll(async () => (await rulesOf(admin)).courtLimit.centre).toBe(before.courtLimit.centre - 1)
    await page.getByRole('button', { name: 'Více · Kurtů najednou' }).click()
    await expect.poll(async () => (await rulesOf(admin)).courtLimit.centre).toBe(before.courtLimit.centre)

    // The group dialog lists the overrides against the live default; closing it saves nothing.
    await page.getByRole('button', { name: 'Upravit více kurtů podle skupiny' }).click()
    const dialog = page.getByRole('dialog', { name: 'Více kurtů podle skupiny' })
    await expect(dialog).toContainText(`Výchozí počet je ${String(before.courtLimit.centre)}.`)
    await expect(dialog.getByText('Členové', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Studenti', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    expect((await rulesOf(admin)).courtLimit).toEqual(before.courtLimit)
  } finally {
    await restore(admin, before)
  }
})
