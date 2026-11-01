import { expect, test } from '@playwright/test'

import { signInCustomerAt } from '../support/booking.ts'
import { psql } from '../support/db.ts'
import { platformUrl } from '../support/platform.ts'
import { accessToken, centreApi, centreUrl, signInStaff } from '../support/stack.ts'

// A platform admin with no staff role and no grant at a centre sees its site as a customer does (XC-20): one quiet line
// says who they are and links to the console. Signing in and looking around leaves no customer data behind.
const PLATFORM_ADMIN = 'test-platform-admin'
const CONSOLE = 'Otevřít konzoli'
const NOTE = 'Jste přihlášeni jako správce platformy. Tady vidíte centrum jako zákazník.'
const SEEDED_CUSTOMER = 'c2000000-0000-4000-8000-000000000101'

const adminCustomerRows = () =>
  psql(`
select count(*) from customer_profile p
  join identity_user_account a on a.id = p.user_account_id where a.email = '${PLATFORM_ADMIN}@example.com';
select count(*) from customer_consent c
  join customer_profile p on p.id = c.customer_profile_id
  join identity_user_account a on a.id = p.user_account_id where a.email = '${PLATFORM_ADMIN}@example.com';
`)

test('a platform admin on a centre host gets the line, the console link and no customer data', async ({
  page,
  request,
}) => {
  const before = adminCustomerRows()
  await page.goto(centreUrl('jih', '/start'))
  await signInStaff(page, PLATFORM_ADMIN)
  await page.waitForURL(centreUrl('jih', '/profile/complete'))
  await expect(page.getByText(NOTE)).toBeVisible()

  await page.goto(centreUrl('jih', '/'))
  await expect(page.getByText(NOTE)).toBeVisible()
  expect(adminCustomerRows(), 'looking around creates no profile or consent').toBe(before)

  const token = await accessToken(request, PLATFORM_ADMIN, { staff: true })
  const headers = { authorization: `Bearer ${token}` }
  for (const response of [
    await request.post(centreApi('jih', '/customers/list'), { headers, data: {} }),
    await request.get(centreApi('jih', `/customers/${SEEDED_CUSTOMER}/card`), { headers }),
  ]) {
    expect(response.status(), response.url()).toBe(404)
  }

  const link = page.getByRole('link', { name: CONSOLE })
  await expect(link).toHaveAttribute('href', platformUrl('/'))
  const { height } = (await link.boundingBox()) ?? { height: 0 }
  expect(height).toBeGreaterThanOrEqual(44)
  await link.click()
  await page.waitForURL(platformUrl('/centres'))
  await expect(page.getByRole('heading', { level: 1, name: 'Centra' })).toBeVisible()
})

test('a customer gets no line', async ({ page }) => {
  await signInCustomerAt(page, 'test-customer', centreUrl('jih', '/'))
  await expect(page.getByRole('link', { name: 'Rezervace' }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Přihlásit se' })).toHaveCount(0)
  await expect(page.getByText(NOTE)).toHaveCount(0)
  await expect(page.getByRole('link', { name: CONSOLE })).toHaveCount(0)
})
