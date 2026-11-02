import { expect, type Locator, type Page, test } from '@playwright/test'

import {
  type CentreClient,
  centreClient,
  centreToday,
  expectApiError,
  expectThemeColour,
  SEED,
} from '../support/catalogue.ts'
import {
  evaCourtStillAhead,
  PEOPLE,
  qeLastName,
  qePhone,
  qeWalkIn,
  RECEPTION,
  reseed,
  search,
  sweepWalkIns,
} from '../support/customers.ts'
import { expectMinTarget } from '../support/page.ts'
import {
  block,
  bookingPanel,
  cancelDesk,
  dayGrid,
  dayOf,
  deskBook,
  freeSlot,
  H,
  newBookingDialog,
  openCalendar,
  type Panel,
  panelOf,
  pastHour,
  quietWeekday,
  slotAt,
  squash,
} from '../support/reception.ts'
import { centreUrl, signInStaff } from '../support/stack.ts'

// A desk booking opens the payment right after it is created (payments design §2.11); these specs leave it for later.
const skipPayment = (page: Page) =>
  page.getByRole('dialog', { name: 'Přijmout platbu' }).getByRole('button', { name: 'Zrušit' }).click()

// A booking at the desk (spec §4.6 CAL-3, BKG-5, BKG-8, AUTH-5, XC-7; design §2.3, §8.2, §18; mockups
// screen-reception-new-booking, G-R12 to G-R18), as the real desk user. Every booking sits on a quiet weekday well
// ahead and is cancelled after its test; a QE walk-in is merged into the lasting "QE Odložený" profile.

test.beforeAll(reseed)
test.afterAll(reseed)

const openSlot = async (page: Page, time: string, court: string) => {
  await freeSlot(dayGrid(page), time, court).click()
  const dialog = newBookingDialog(page)
  await expect(dialog.getByRole('button', { name: /^Vytvořit/ })).toBeVisible()
  return dialog
}

const fillWalkIn = async (dialog: Locator, lastName: string, phone: string) => {
  await dialog.getByRole('button', { name: 'Walk-in bez účtu' }).click()
  await dialog.getByLabel('Jméno').fill('QE')
  await dialog.getByLabel('Příjmení').fill(lastName)
  await dialog.getByLabel('Telefon').fill(phone)
}

const pickCustomer = async (page: Page, dialog: Locator, query: string, name: string) => {
  await dialog.getByRole('combobox', { name: 'Hledat zákazníka' }).fill(query)
  await page
    .getByRole('listbox', { name: 'Výsledky hledání' })
    .getByRole('option')
    .filter({ hasText: name })
    .first()
    .click()
  await expect(dialog.getByText(name, { exact: true })).toBeVisible()
}

const createdBooking = async (client: CentreClient, date: string, name: string) => {
  const day = await dayOf(client, date)
  const found = day.bookings.find((booking) => booking.customerName === name)
  if (!found) throw new Error(`No booking of ${name} on ${date}`)
  return panelOf(client, found.id)
}

test.describe('walk-in (CAL-3, AUTH-5, G-R14)', () => {
  test('from a slot: prefilled, priced, created at once and shown amber; the walk-in has no pay later', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 21)
    const lastName = qeLastName('Pultový')
    const phone = qePhone()
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '9:00', 'Kurt 2')

    // The folded slot card, the lengths, nobody chosen yet.
    await expect(dialog.getByText('Squash · Kurt 2')).toBeVisible()
    await expect(dialog.getByText(/od 9:00/)).toBeVisible()
    for (const minutes of [30, 60, 90, 120])
      await expect(dialog.getByRole('radio', { name: `${String(minutes)} min` })).toBeVisible()
    await expect(dialog.getByText('Nejdřív vyberte zákazníka')).toBeVisible()

    await fillWalkIn(dialog, lastName, phone)
    await expect(page.getByRole('dialog', { name: 'Nová rezervace · walk-in' })).toBeVisible()
    await expect(dialog.getByText('Vytvoří se profil', { exact: false })).toBeVisible()
    await expect(dialog.getByText('Pro walk-in nepovoleno')).toBeVisible()
    await expect(dialog.getByRole('radio', { name: /Zaplatit později/ })).toBeDisabled()
    await expect(dialog.getByText(/^Běžná cena · 9:00–10:00/)).toBeVisible()
    await expect(dialog.getByText('300 Kč')).toBeVisible()

    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await expect(page.getByText(/^Rezervace je vytvořená: Kurt 2/)).toBeVisible()
    await skipPayment(page)
    const name = `QE ${lastName}`
    const shown = block(dayGrid(page), name)
    await expect(shown).toBeVisible()
    await expect(shown).toHaveClass(/unpaid/)
    await expect(shown.locator('.mk.kc')).toHaveText('Kč')
    await expectThemeColour(shown, 'backgroundColor', 'palette-warningTint')

    const booking = await createdBooking(client, quiet.date, name)
    try {
      expect(booking).toMatchObject({
        status: 'confirmed_unpaid',
        source: 'desk',
        payLater: false,
        totalMinor: 30_000,
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 30_000 },
        resource: { id: squash(2) },
      })
      expect(booking.history.map((event) => event.kind)).toContain('created')
    } finally {
      await cancelDesk(client, [booking.id])
      await sweepWalkIns(client, [booking.customer.id])
    }
  })

  test('the phone of an existing profile, typed locally, offers that profile instead of a new one (RF5)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 21)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '11:00', 'Kurt 2')
    const before = (await search(client, '+420 777 123 456')).total

    await fillWalkIn(dialog, 'Novák', '777 123 456')
    await expect(dialog.getByText(/Petr Novák/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Vybrat' }).click()
    await expect(page.getByRole('dialog', { name: 'Nová rezervace', exact: true })).toBeVisible()
    await expect(dialog.getByLabel('Telefon')).toHaveCount(0)
    await expect(dialog.getByText('Petr Novák', { exact: true })).toBeVisible()

    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await skipPayment(page)
    await expect(block(dayGrid(page), 'Petr Novák')).toBeVisible()
    const booking = await createdBooking(client, quiet.date, 'Petr Novák')
    try {
      expect(booking.customer.id).toBe(PEOPLE.petrNovak)
      expect((await search(client, '+420 777 123 456')).total, 'no second profile').toBe(before)
    } finally {
      await cancelDesk(client, [booking.id])
    }
  })

  test('an impossible phone stays on the field; a refused walk-in leaves no profile (§2.3, call 2)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 21)
    const lastName = qeLastName('Odmítnutý')
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '13:00', 'Kurt 3')
    await fillWalkIn(dialog, lastName, '12')
    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await expect(dialog.getByRole('button', { name: 'Vytvořit rezervaci' })).toBeVisible()
    await expect(dialog.getByLabel('Telefon')).toHaveAttribute('aria-invalid', 'true')
    expect((await search(client, lastName)).total).toBe(0)
  })
})

test('a time without a price: the quote answers 200, "Bez ceny" with the reason and no create; the create still refuses (G-R16)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const quiet = await quietWeekday(client, 21)
  await openCalendar(page, RECEPTION, { activity: SEED.tenis, date: quiet.date })
  const answer = page.waitForResponse(
    (response) => response.request().method() === 'POST' && response.url().endsWith('/api/pricing/desk-quotes'),
  )
  // The seed's one on purpose: the winter clay list ends at 21:00 (until 30 April 2027).
  await freeSlot(dayGrid(page, 'Tenis'), '21:00', 'Kurt 1').click()
  const dialog = newBookingDialog(page)
  await fillWalkIn(dialog, qeLastName('Bezcenový'), qePhone())
  const response = await answer
  expect(response.status()).toBe(200)
  expect(await response.json()).toMatchObject({ priced: false, reason: 'no_price_row' })

  await expect(dialog.getByText('Bez ceny')).toBeVisible()
  await expect(dialog.getByText('Ceník pro tento čas nemá cenu. Doplní ji správce centra.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: /^Vytvořit/ })).toBeDisabled()

  await expectApiError(
    await client.send('POST', '/reception/bookings', {
      activityId: SEED.tenis,
      resourceId: SEED.tenisKurt1,
      startsAt: slotAt(quiet, H(21)),
      minutes: 60,
      addOns: [],
      customerProfileId: PEOPLE.eva,
      payment: 'at_desk',
      expectedFingerprint: 'a'.repeat(64),
    }),
    409,
    'PRICE_UNAVAILABLE',
  )
})

test.describe('an existing customer (BKG-5, CUS-7, G-R15, G-R17)', () => {
  test('the group price and "pay later" with its reason; the choice is stored', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 21)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '10:00', 'Kurt 4')
    const { firstName, lastName } = await client.json<{ firstName: string; lastName: string }>(
      'GET',
      `/customers/${PEOPLE.jana}/card`,
      200,
    )
    const name = `${firstName} ${lastName}`
    await pickCustomer(page, dialog, name, name)

    await expect(dialog.getByText(/^Cena skupiny/)).toBeVisible()
    await expect(dialog.getByText(/nejnižší ze skupin/)).toBeVisible()
    await expect(dialog.getByText('Povoleno pro skupinu Členové')).toBeVisible()
    await dialog.getByRole('radio', { name: /Zaplatit později/ }).check()
    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await expect(block(dayGrid(page), name)).toBeVisible()

    const booking = await createdBooking(client, quiet.date, name)
    try {
      expect(booking).toMatchObject({ payLater: true, status: 'confirmed_unpaid', source: 'desk' })
    } finally {
      await cancelDesk(client, [booking.id])
    }
  })

  test('a blocked customer shows the warning and still books; a merged-away profile swaps to its survivor (RF5)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 21)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const blocked = await openSlot(page, '12:00', 'Kurt 5')
    await pickCustomer(page, blocked, 'Petr Dvořák', 'Petr Dvořák')
    await expect(blocked.getByText('Online rezervace zablokované')).toBeVisible()
    await expect(blocked.getByText('Rezervaci na recepci to nebrání.')).toBeVisible()
    await blocked.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await skipPayment(page)
    await expect(block(dayGrid(page), 'Petr Dvořák')).toBeVisible()
    const first = await createdBooking(client, quiet.date, 'Petr Dvořák')
    expect(first.customer.id).toBe(PEOPLE.petrDvorak)

    const survivorName = qeLastName('Přežívá')
    const duplicateName = qeLastName('Sloučený')
    const survivor = await qeWalkIn(client, survivorName)
    const duplicate = await qeWalkIn(client, duplicateName)
    const dialog = await openSlot(page, '14:00', 'Kurt 5')
    await dialog.getByRole('radio', { name: '90 min' }).click()
    await pickCustomer(page, dialog, duplicateName, `QE ${duplicateName}`)
    await client.json('POST', `/customers/${survivor.id}/merge`, 200, { duplicateId: duplicate.id })

    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await expect(page.getByText(`Profil byl sloučený, rezervace bude pro QE ${survivorName}.`)).toBeVisible()
    await expect(dialog.getByText(`QE ${survivorName}`, { exact: true })).toBeVisible()
    await expect(dialog.getByRole('radio', { name: '90 min' })).toBeChecked()
    await expect(dialog.getByText('Squash · Kurt 5')).toBeVisible()
    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await skipPayment(page)
    await expect(block(dayGrid(page), `QE ${survivorName}`)).toBeVisible()

    const second = await createdBooking(client, quiet.date, `QE ${survivorName}`)
    try {
      expect(second.customer.id).toBe(survivor.id)
      expect(second.minutes).toBe(90)
    } finally {
      await cancelDesk(client, [first.id, second.id])
      await sweepWalkIns(client, [survivor.id])
    }
  })

  test("the card's “Nová rezervace” carries the customer to the next free slot, never in the URL (§7.3, G-R26)", async ({
    page,
  }) => {
    evaCourtStillAhead()
    await page.goto(centreUrl('jih', `/customers/${PEOPLE.eva}`))
    await signInStaff(page, RECEPTION)
    await expect(page.getByText('Poznámky personálu')).toBeVisible()
    await page.getByRole('button', { name: 'Nová rezervace' }).click()
    await expect(page).toHaveURL(/\/calendar/)
    const notice = page.getByRole('status').filter({ hasText: 'Vyberte volný termín · Eva Svobodová' })
    await expect(notice).toBeVisible()
    expect(page.url()).not.toMatch(/Svobodov|c2000000/)

    // The notice stays across days and a cancelled dialog, until it is dismissed; nothing is booked here.
    await page.getByRole('button', { name: 'Další den' }).click()
    await expect(notice).toBeVisible()
    await dayGrid(page).locator('button.plus').first().click()
    const dialog = newBookingDialog(page)
    await expect(dialog.getByText('Eva Svobodová', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Dluh 150 Kč', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Studenti').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(notice).toBeVisible()
    await notice.getByRole('button', { name: 'Zrušit' }).click()
    await expect(notice).toHaveCount(0)
  })
})

test.describe('several courts and courts taken meanwhile (G-R12, XC-7, multi-court)', () => {
  const pickCourts = async (page: Page, dialog: Locator, courts: readonly string[]) => {
    await dialog.getByRole('button', { name: /^Kurty/ }).click()
    for (const court of courts) await page.getByRole('option', { name: new RegExp(`^${court}`) }).click()
    await page.keyboard.press('Escape')
  }

  test('from the header: start, two courts priced per court, one order with a booking per court', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 25)
    const lastName = qeLastName('Skupina')
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    await page.getByRole('button', { name: 'Nová rezervace' }).click()
    const dialog = newBookingDialog(page)
    await expect(dialog.getByText('Jeden nebo více kurtů na stejný čas.')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /^Vytvořit/ })).toBeDisabled()

    await dialog.getByRole('button', { name: /^Začátek/ }).click()
    await page.getByRole('option', { name: '10:00', exact: true }).click()
    await pickCourts(page, dialog, ['Kurt 1', 'Kurt 3'])
    await expect(dialog.getByText('Kurt 1 · 60 min')).toBeVisible()
    await expect(dialog.getByText('Kurt 3 · 60 min')).toBeVisible()
    await expect(dialog.getByText(/10:00–11:00 · 2 kurty/)).toBeVisible()
    await expect(dialog.getByText('600 Kč')).toBeVisible()

    await fillWalkIn(dialog, lastName, qePhone())
    await dialog.getByRole('button', { name: 'Vytvořit 2 rezervace' }).click()
    await expect(page.getByText(/^Rezervace jsou vytvořené: Kurt 1, Kurt 3/)).toBeVisible()
    await skipPayment(page)
    const name = `QE ${lastName}`
    await expect(block(dayGrid(page), name)).toHaveCount(2)

    const day = await dayOf(client, quiet.date)
    const made = day.bookings.filter((booking) => booking.customerName === name)
    expect(made.map((booking) => booking.resourceId).sort()).toEqual([squash(1), squash(3)])
    const first = await panelOf(client, made[0]?.id ?? '')
    try {
      expect(first.siblings).toHaveLength(1)
      // The panel names the order's other court, and its name opens that court's panel.
      await block(dayGrid(page), name).first().click()
      const opened = bookingPanel(page)
      await opened.getByRole('link', { name: 'Kurt 3', exact: true }).click()
      await expect(opened.getByText(/Squash · Kurt 3 · 60 min/)).toBeVisible()
      await expect(opened.getByRole('link', { name: 'Kurt 1', exact: true })).toBeVisible()
    } finally {
      await cancelDesk(
        client,
        made.map((booking) => booking.id),
      )
      await sweepWalkIns(client, [first.customer.id])
    }
  })

  test('a court taken while the dialog is open: the toast names that court, the slot says so, nothing is written', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 25)
    const lastName = qeLastName('Pozdní')
    const phone = qePhone()
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '15:00', 'Kurt 4')
    await dialog.getByRole('button', { name: 'Změnit' }).click()
    await pickCourts(page, dialog, ['Kurt 5'])
    await dialog.getByRole('button', { name: 'Hotovo' }).click()
    await expect(dialog.getByText('Squash · Kurt 4 a Kurt 5')).toBeVisible()
    await fillWalkIn(dialog, lastName, phone)
    await expect(dialog.getByRole('button', { name: 'Vytvořit 2 rezervace' })).toBeEnabled()

    const other = await deskBook(client, { day: quiet, minute: H(15), courts: [squash(5)] })
    try {
      await dialog.getByRole('button', { name: 'Vytvořit 2 rezervace' }).click()
      await expect(page.getByText('Kurt 5 v 15:00: termín je mezitím obsazený. Vyberte jiný čas.')).toBeVisible()
      await expect(dialog.getByText(/Kurt 5: už obsazeno/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Vytvořit 2 rezervace' })).toBeDisabled()
      expect((await search(client, phone)).total, 'the walk-in rolled back with the booking').toBe(0)
      const day = await dayOf(client, quiet.date)
      expect(day.bookings.map((booking) => booking.id)).toEqual([other.id])
      // Behind the dialog the grid already shows who took it.
      await expect(page.locator('button.bk', { hasText: other.customer.name })).toBeAttached()
    } finally {
      await cancelDesk(client, [other.id])
      await sweepWalkIns(client, [other.customer.id])
    }
  })

  test('an online hold wins the race, and a court in the single form is named too (XC-7, G-R16)', async ({
    page,
    request,
  }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 9)
    const customer = await centreClient(request, 'test-customer', 'jih', { staff: false })
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '16:00', 'Kurt 6')
    await fillWalkIn(dialog, qeLastName('Závod'), qePhone())
    await expect(dialog.getByRole('button', { name: 'Vytvořit rezervaci' })).toBeEnabled()

    const held = await customer.json<{ orderId: string }>('POST', '/bookings', 201, {
      activityId: SEED.squash,
      items: [{ resourceId: squash(6), startsAt: slotAt(quiet, H(16)), minutes: 60 }],
    })
    try {
      await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
      await expect(page.getByText('Kurt 6 v 16:00: termín je mezitím obsazený. Vyberte jiný čas.')).toBeVisible()
      await expect(dialog.getByText(/už obsazeno/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Vytvořit rezervaci' })).toBeDisabled()
      await expect(page.locator('button.bk.held')).toBeAttached()
    } finally {
      await customer.send('DELETE', `/bookings/orders/${held.orderId}/hold`)
    }
  })

  test('the changed price shows as a banner, the fresh quote is confirmed again (G-R16)', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 25)
    const lastName = qeLastName('Cena')
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const dialog = await openSlot(page, '9:00', 'Kurt 6')
    await fillWalkIn(dialog, lastName, qePhone())
    await expect(dialog.getByRole('button', { name: 'Vytvořit rezervaci' })).toBeEnabled()

    // The real api refuses a fingerprint that no longer matches; a price list edit is not needed to get there.
    await page.route(/\/reception\/bookings$/, async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      await route.continue({ postData: { ...body, expectedFingerprint: 'f'.repeat(64) } })
    })
    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await expect(dialog.getByText('Cena se mezitím změnila na 300 Kč.', { exact: false })).toBeVisible()
    await page.unroute(/\/reception\/bookings$/)

    await dialog.getByRole('button', { name: 'Vytvořit rezervaci' }).click()
    await skipPayment(page)
    const name = `QE ${lastName}`
    await expect(block(dayGrid(page), name)).toBeVisible()
    const booking = await createdBooking(client, quiet.date, name)
    await cancelDesk(client, [booking.id])
    await sweepWalkIns(client, [booking.customer.id])
  })

  test('a length that does not fit is disabled with the reason (G-R13)', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 25)
    const next: Panel = await deskBook(client, { day: quiet, minute: H(10), courts: [squash(1)] })
    try {
      await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
      const dialog = await openSlot(page, '9:00', 'Kurt 1')
      await expect(dialog.getByRole('radio', { name: '60 min' })).toBeEnabled()
      await expect(dialog.getByRole('radio', { name: '90 min' })).toBeDisabled()
      await expect(dialog.getByRole('radio', { name: '120 min' })).toBeDisabled()
      await expect(dialog.getByText('Nevejde se: v 10:00 začíná další rezervace')).toBeVisible()
    } finally {
      await cancelDesk(client, [next.id])
      await sweepWalkIns(client, [next.customer.id])
    }
  })

  test('the dialog keeps its targets and its theme in both schemes (fidelity 4, 7, 8)', async ({ page, request }) => {
    const client = await centreClient(request, RECEPTION)
    const quiet = await quietWeekday(client, 25)
    await openCalendar(page, RECEPTION, { activity: SEED.squash, date: quiet.date })
    const check = async () => {
      const dialog = await openSlot(page, '9:00', 'Kurt 1')
      await expect(dialog.getByRole('button', { name: 'Vytvořit rezervaci' })).toBeEnabled()
      await expectMinTarget(dialog.getByRole('button', { name: 'Vytvořit rezervaci' }))
      await expectMinTarget(dialog.getByRole('button', { name: 'Změnit' }))
      await expectMinTarget(dialog.getByRole('radio', { name: '60 min' }))
      await expectMinTarget(dialog.getByRole('button', { name: 'Walk-in bez účtu' }))
      await expectThemeColour(dialog.getByText('Délka', { exact: true }), 'color', 'palette-text-secondary')
      await expect(dialog.getByText(/receptionBooking|receptionCalendar/)).toHaveCount(0)
      await page.keyboard.press('Escape')
    }
    await check()
    await page.evaluate(() => {
      localStorage.setItem('mui-mode', 'dark')
    })
    await page.reload()
    await check()
    await page.evaluate(() => {
      localStorage.removeItem('mui-mode')
    })
  })
})

test('the header on a past day opens on today, offering no start the api would refuse (§2.3, G-R12)', async ({
  page,
  request,
}) => {
  const client = await centreClient(request, RECEPTION)
  const past = await pastHour(client, 10)
  await openCalendar(page, RECEPTION, { activity: SEED.squash, date: past.day.date })
  await expect(dayGrid(page)).toBeVisible()
  await expect(dayGrid(page).locator('button.plus')).toHaveCount(0)
  await page.getByRole('button', { name: 'Nová rezervace' }).click()
  const dialog = newBookingDialog(page)
  const [year, month, date] = centreToday().split('-').map(Number)
  await expect(dialog.getByRole('button', { name: /^Den/ })).toContainText(
    `${String(date)}. ${String(month)}. ${String(year)}`,
  )
  const today = await dayOf(client, centreToday())
  await dialog.getByRole('button', { name: /^Začátek/ }).click()
  await expect(page.getByRole('listbox')).toBeAttached()
  // Late in the evening today has no start left: the list is empty then, which refuses nothing either.
  const startsLeft = today.grid.filter(({ minute }) => minute + today.slotMinutes > (today.nowMinute ?? 0))
  if (startsLeft.length > 0) await expect(page.getByRole('option').first()).toBeVisible()
  for (const label of await page.locator('[role="option"]:not([aria-disabled="true"])').allTextContents()) {
    const [hours = 0, minutes = 0] = (/\d+:\d+/u.exec(label)?.[0] ?? '').split(':').map(Number)
    expect(hours * 60 + minutes + today.slotMinutes).toBeGreaterThan(today.nowMinute ?? 0)
  }
})
