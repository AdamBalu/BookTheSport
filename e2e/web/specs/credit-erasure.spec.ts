import { expect, type Page, test } from '@playwright/test'

import { centreClient, expectThemeColour } from '../support/catalogue.ts'
import { needsThrowawayDatabase, openDelete, signInLogin } from '../support/customer-data.ts'
import { ADMIN, openCardSignedIn, reseed } from '../support/customers.ts'
import { psqlOwner } from '../support/db.ts'
import { expectMinTarget, expectNoHorizontalScroll } from '../support/page.ts'

// Erasure with credit (credit design §8.3, G-KC10; plan CW5), on the real stack and the C8 seed. It anonymises a seeded
// person, so a throwaway database only; the reseed puts that person back.

const ROMAN = 'c2000000-0000-4000-8000-000000001001'
const BOHUMIL = 'c2000000-0000-4000-8000-000000001004'
const CUSTOMER = { email: 'test-customer', password: 'test-customer' }

// "1 240 Kč" as the page writes it, any space between the groups and before the currency.
const koruny = (minor: number) => `${new Intl.NumberFormat('cs-CZ').format(minor / 100).replace(/\s/g, '\\s')}\\sKč`

const setPayout = async (page: Page, payoutAllowed: boolean) => {
  const admin = await centreClient(page.request, ADMIN)
  await admin.json('PATCH', '/credit-settings', 200, { payoutAllowed })
}

const openAnonymise = async (page: Page) => {
  await page.getByRole('button', { name: 'Další akce' }).click()
  await page.getByRole('menuitem', { name: 'Anonymizovat zákazníka' }).click()
  const dialog = page.getByRole('dialog', { name: 'Anonymizovat zákazníka?' })
  await expect(dialog.getByText(/Nelze to vrátit/)).toBeVisible()
  return dialog
}

const creditEntries = (profileId: string) =>
  psqlOwner(
    `SELECT count(*) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id WHERE a.customer_profile_id = '${profileId}' AND a.kind = 'customer_credit'`,
  )
const creditBalance = (profileId: string) =>
  psqlOwner(
    `SELECT -coalesce(sum(e.amount_minor), 0) FROM ledger_entry e JOIN ledger_account a ON a.id = e.account_id WHERE a.customer_profile_id = '${profileId}' AND a.kind = 'customer_credit'`,
  )

test.beforeEach(needsThrowawayDatabase)
test.afterAll(reseed)

test('self-service: the balance blocks, and the sentence follows the payout setting', async ({ page }) => {
  // The balance as it stands: other specs of the stack top it up and spend it.
  const wallet = await centreClient(page.request, CUSTOMER.email, 'jih', { staff: false })
  const { balanceMinor } = await wallet.json<{ balanceMinor: number }>('GET', '/me/wallet', 200)
  expect(balanceMinor, 'test-customer still holds credit').toBeGreaterThan(0)
  const credit = `Máte kredit ${koruny(balanceMinor)}\\.`
  await signInLogin(page, 'jih', CUSTOMER)

  const off = await openDelete(page, 'centre')
  await expect(
    off.getByText(new RegExp(`${credit} Nejdřív ho vyčerpejte, nebo se domluvte s recepcí\\.`, 'u')),
  ).toBeVisible()
  await expect(off.getByRole('button', { name: 'Smazat', exact: true })).toBeDisabled()
  await off.getByRole('button', { name: 'Zrušit' }).click()
  await expect(off).toBeHidden()

  await setPayout(page, true)
  try {
    await page.reload()
    const on = await openDelete(page, 'centre')
    await expect(
      on.getByText(new RegExp(`${credit} Nejdřív ho vyčerpejte, nebo si ho nechte vyplatit na recepci\\.`, 'u')),
    ).toBeVisible()
    await expect(on.getByRole('button', { name: 'Smazat', exact: true })).toBeDisabled()
  } finally {
    await setPayout(page, false)
  }
})

test('admin, payout on: "Vyplatit" opens the payout, and afterwards the block is gone', async ({ page }) => {
  await openCardSignedIn(page, ADMIN, ROMAN)
  await setPayout(page, true)
  try {
    const dialog = await openAnonymise(page)
    await expect(dialog.getByText(/^500\sKč$/u)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Anonymizovat', exact: true })).toBeDisabled()
    await expect(dialog.getByText('Nebo kredit nejdřív vyplatit a pak anonymizovat.')).toBeVisible()
    const offer = dialog.getByRole('button', { name: 'Vyplatit', exact: true })
    await expectMinTarget(offer)
    await offer.click()

    const payout = page.getByRole('dialog', { name: 'Vyplatit kredit' })
    await payout.getByRole('button', { name: /^Vyplatit 500\sKč$/u }).click()
    await expect(payout).toBeHidden()

    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await expect(dialog.getByText('Nebo kredit nejdřív vyplatit a pak anonymizovat.')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Anonymizovat', exact: true })).toBeEnabled()
    expect(creditBalance(ROMAN)).toBe('0')
  } finally {
    await setPayout(page, false)
  }
})

test('admin, payout off: only the tick, which moves no money; the figure stays on the anonymised profile', async ({
  page,
  request,
}) => {
  const admin = await centreClient(request, ADMIN)
  const entries = creditEntries(BOHUMIL)
  const balance = creditBalance(BOHUMIL)
  expect(balance).toBe('20000')
  const refused = await admin.send('POST', `/customers/${BOHUMIL}/anonymise`, { acceptDebt: false })
  expect(refused.status()).toBe(409)
  expect(await refused.text()).toContain('ERASURE_BLOCKED')

  await page.setViewportSize({ width: 375, height: 800 })
  await openCardSignedIn(page, ADMIN, BOHUMIL)
  const dialog = await openAnonymise(page)
  await expect(
    dialog.getByText(/Zůstatek 200\sKč zůstane v evidenci bez jména a už ho nikdo nevyužije\./u),
  ).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Vyplatit', exact: true })).toHaveCount(0)
  const confirm = dialog.getByRole('button', { name: 'Anonymizovat', exact: true })
  await expect(confirm).toBeDisabled()
  await expectThemeColour(dialog.getByText('Ponechat zůstatek bez jména'), 'color', 'palette-text-primary')
  await expectNoHorizontalScroll(page)

  await dialog.getByText('Ponechat zůstatek bez jména').click()
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect(page.getByText('Profil je anonymizovaný.')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Anonymizovaný profil' })).toBeVisible()

  expect(creditEntries(BOHUMIL), 'no ledger entry posted').toBe(entries)
  expect(creditBalance(BOHUMIL), 'the figure stays').toBe(balance)
})
