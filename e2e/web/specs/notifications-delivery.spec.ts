import { type APIRequestContext, expect, test } from '@playwright/test'

import { type CentreClient, SEED } from '../support/catalogue.ts'
import { qeLastName, qePhone } from '../support/customers.ts'
import { psql, psqlOwner } from '../support/db.ts'
import { mailHeaders, mailsTo, mailViewUrl, onlyMail } from '../support/mailpit.ts'
import {
  adminClient,
  ageBooking,
  ageRow,
  bookSomewhere,
  cancelMine,
  confirmHeld,
  type Customer,
  deleteCustomers,
  expectRow,
  freeHourOn,
  holdSomewhere,
  kurt,
  mailStart,
  needsThrowawayDatabase,
  newCustomer,
  NOHEJBAL,
  onlyRow,
  receptionClient,
  refusingSmtp,
  rowsOf,
  runTask,
  sendMail,
  shiftIntoFeeWindow,
  soldOutEvening,
  SQUASH,
  uniqueAddress,
  withReminderLead,
} from '../support/notifications.ts'
import { failOnDialog } from '../support/page.ts'
import { platformApi } from '../support/platform.ts'
import { cancelDesk, dayOf, deskBook, H, panelOf, previewMove, slotAt } from '../support/reception.ts'

// What must hold when things go wrong (design §5, §6, §12; plan Review Focus), on the real worker, real SMTP and real
// causes. Clocks a spec cannot wait for are rows' own instants moved by SQL, on the throwaway database only.

test.beforeEach(needsThrowawayDatabase)
test.afterAll(({ request }) => deleteCustomers(request))

const CONFIRMED_CS = 'Rezervace potvrzena: '

type WalkIn = { id: string }

// A desk profile with or without an address; no account, so a merge can take it.
const deskProfile = (reception: CentreClient, email?: string) =>
  reception.json<WalkIn>('POST', '/customers/walk-in', 201, {
    firstName: 'QE',
    lastName: qeLastName('Pošta'),
    phone: qePhone(),
    ...(email ? { email } : {}),
  })

// A desk booking of a profile, a week ahead on the desk's own court of the day.
const deskBookingOf = async (reception: CentreClient, customerProfileId: string, offset = 0) => {
  const spot = await freeSquashSpot(reception, offset)
  const panel = await deskBook(reception, {
    activityId: SQUASH,
    day: spot.day,
    minute: spot.minute,
    courts: [spot.court],
    customerProfileId,
  })
  return { bookingId: panel.id, ...spot }
}

// Any free hour on Kurt 5 or 6, read from the desk's own view of the day.
const freeSquashSpot = async (reception: CentreClient, offset: number) => {
  for (let tries = 0; tries < 40; tries += 1) {
    const date = new Date(Date.now() + (7 + ((offset + tries) % 8)) * 86_400_000).toISOString().slice(0, 10)
    const day = await dayOf(reception, date, SQUASH)
    for (const court of [kurt(5), kurt(6)]) {
      for (let hour = 9; hour < 20; hour += 1) {
        const taken = day.bookings.some(
          ({ resourceId, startMinute, endMinute }) =>
            resourceId === court && startMinute < H(hour + 1) && endMinute > H(hour),
        )
        if (day.state === 'open' && !taken) return { day, court, minute: H(hour) }
      }
    }
  }
  throw new Error('No free desk hour on Squash.')
}

// A desk move with its fingerprint, as the calendar's confirm sends it.
const deskMove = async (reception: CentreClient, bookingId: string, resourceId: string, startsAt: string) => {
  const panel = await panelOf(reception, bookingId)
  const preview = await previewMove(reception, bookingId, resourceId, startsAt)
  await reception.json('POST', `/reception/bookings/${bookingId}/move`, 200, {
    resourceId,
    startsAt,
    expectedFingerprint: preview.fingerprint,
    expectedVersion: panel.version,
  })
  return preview
}

const startsAtOf = (bookingId: string) =>
  new Date(
    psql(
      `SELECT to_char(starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM booking WHERE id = '${bookingId}'`,
    ),
  ).toISOString()

const countTo = async (request: APIRequestContext, to: string, subject = '') =>
  (await mailsTo(request, to)).filter((mail) => mail.Subject.startsWith(subject)).length

test.describe('one e-mail per event (design §5.3)', () => {
  test('rerunning the worker sends nothing again', async ({ request }) => {
    const customer = await newCustomer(request)
    await bookSomewhere(customer)
    await sendMail()
    await sendMail()
    expect(await countTo(request, customer.email)).toBe(1)
    const row = onlyRow(customer.profileId, 'booking_confirmed')
    expectRow(row, 'sent')
    expect(row.attempts).toBe(1)
  })

  test('three workers at once: every row goes out once, on real PostgreSQL', async ({ request }) => {
    const customers: Customer[] = []
    for (let index = 0; index < 6; index += 1) customers.push(await newCustomer(request))
    for (const customer of customers) await bookSomewhere(customer, { courts: [kurt(index6(customers, customer))] })
    const runs = await Promise.all([
      runTask('notifications-send'),
      runTask('notifications-send'),
      runTask('notifications-send'),
    ])
    expect(runs.map(({ code }) => code)).toEqual([0, 0, 0])
    for (const customer of customers) {
      expect(await countTo(request, customer.email), customer.email).toBe(1)
      expect(onlyRow(customer.profileId, 'booking_confirmed').attempts).toBe(1)
    }
  })
})

const index6 = (all: readonly Customer[], one: Customer): 5 | 6 => (all.indexOf(one) % 2 === 0 ? 5 : 6)

test.describe('the recipient is read at send time (design §2.4)', () => {
  test("a merged duplicate with no address: the survivor gets it, in the survivor's language", async ({ request }) => {
    const admin = await adminClient(request)
    const reception = await receptionClient(request)
    const survivor = await newCustomer(request, { language: 'en', label: 'surv' })
    const duplicate = await deskProfile(reception)
    const { bookingId } = await deskBookingOf(reception, duplicate.id)
    const row = onlyRow(duplicate.id, 'booking_confirmed')
    expect(row.status).toBe('pending')

    await admin.json('POST', `/customers/${survivor.profileId}/merge`, 200, { duplicateId: duplicate.id })
    const moved = rowsOf(survivor.profileId, 'booking_confirmed')
    expect(moved.map(({ id }) => id)).toEqual([row.id])
    expect(moved[0]?.language).toBe('en')

    await sendMail()
    const mail = await onlyMail(request, survivor.email, 'Booking confirmed: ')
    expect(mail.HTML).toContain(`/bookings/${bookingId}`)
    expectRow(onlyRow(survivor.profileId, 'booking_confirmed'), 'sent')
  })

  test('a row caught "sending" during the merge comes back by lease and follows the merge', async ({ request }) => {
    const admin = await adminClient(request)
    const reception = await receptionClient(request)
    const survivor = await newCustomer(request, { label: 'lease' })
    const duplicate = await deskProfile(reception)
    await deskBookingOf(reception, duplicate.id, 1)
    const row = onlyRow(duplicate.id, 'booking_confirmed')
    // A worker crashed holding it (claimed 20 minutes ago), so the merge step does not move it.
    psqlOwner(
      `UPDATE notification_outbox SET status = 'sending', attempts = 1, claimed_at = now() - interval '20 minutes' WHERE id = '${row.id}'`,
    )
    await admin.json('POST', `/customers/${survivor.profileId}/merge`, 200, { duplicateId: duplicate.id })
    expect(rowsOf(duplicate.id, 'booking_confirmed').map(({ id }) => id)).toEqual([row.id])

    await sendMail()
    await onlyMail(request, survivor.email, CONFIRMED_CS)
    expectRow(onlyRow(duplicate.id, 'booking_confirmed'), 'sent')
  })

  test('a desk profile with no address: the row ends no_address, no e-mail, and a later address does not resend', async ({
    request,
  }) => {
    const reception = await receptionClient(request)
    const profile = await deskProfile(reception)
    await deskBookingOf(reception, profile.id, 2)
    const { output } = await sendMail()
    expectRow(onlyRow(profile.id, 'booking_confirmed'), 'skipped', 'no_address')
    expect(output, 'the skip logs no noise of its own').not.toContain(profile.id)

    const address = uniqueAddress('later')
    await reception.json('PATCH', `/customers/${profile.id}`, 200, { email: address })
    await sendMail()
    expect(await countTo(request, address)).toBe(0)
  })

  test('an address corrected while queued wins; removed, the row ends no_address (Review Focus 1)', async ({
    request,
  }) => {
    const reception = await receptionClient(request)
    const typo = uniqueAddress('typo')
    const fixed = uniqueAddress('fixed')
    const corrected = await deskProfile(reception, typo)
    await deskBookingOf(reception, corrected.id, 3)
    await reception.json('PATCH', `/customers/${corrected.id}`, 200, { email: fixed })
    const removedAddress = uniqueAddress('removed')
    const removed = await deskProfile(reception, removedAddress)
    await deskBookingOf(reception, removed.id, 4)
    await reception.json('PATCH', `/customers/${removed.id}`, 200, { email: null })

    await sendMail()
    expect(await countTo(request, typo)).toBe(0)
    expect(await countTo(request, fixed, CONFIRMED_CS)).toBe(1)
    expect(await countTo(request, removedAddress)).toBe(0)
    expectRow(onlyRow(removed.id, 'booking_confirmed'), 'skipped', 'no_address')
  })
})

test.describe('never a false e-mail (design §2.3, re-read on every attempt)', () => {
  test('cancelled, then rebooked: the old confirmation is stale, the new one has the new code', async ({ request }) => {
    const customer = await newCustomer(request)
    const first = await bookSomewhere(customer)
    await cancelMine(customer, first.bookingId)
    const { slot } = first
    const rebooked = await customer.client.json<{
      orderId: string
      price: { fingerprint: string; totalMinor: number }
      termsConsent: { version: number } | null
      bookings: { id: string }[]
    }>('POST', '/bookings', 201, {
      activityId: SQUASH,
      items: [{ resourceId: slot.resourceId, startsAt: startsAtOf(first.bookingId), minutes: 60 }],
    })
    await confirmHeld(customer, rebooked)
    await sendMail()

    const rows = rowsOf(customer.profileId, 'booking_confirmed')
    expect(rows).toHaveLength(2)
    expectRow(rows[0] ?? ({} as never), 'skipped', 'stale')
    expectRow(rows[1] ?? ({} as never), 'sent')
    const mail = await onlyMail(request, customer.email, CONFIRMED_CS)
    expect(mail.HTML).toContain(`/bookings/${rebooked.bookings[0]?.id ?? ''}`)
    await onlyMail(request, customer.email, 'Rezervace zrušena: ')
  })

  test('an expired hold the same customer rebooked is stale', async ({ request }) => {
    const same = await newCustomer(request, { label: 'same' })
    const { held, slot } = await holdSomewhere(same)
    const startsAt = startsAtOf(held.bookings[0]?.id ?? '')
    psqlOwner(`UPDATE booking SET hold_expires_at = now() - interval '1 minute' WHERE order_id = '${held.orderId}'`)
    expect((await runTask('booking-holds-expire')).code).toBe(0)
    const again = await same.client.json<typeof held>('POST', '/bookings', 201, {
      activityId: SQUASH,
      items: [{ resourceId: slot.resourceId, startsAt, minutes: 60 }],
    })
    await confirmHeld(same, again)
    await sendMail()
    expectRow(onlyRow(same.profileId, 'booking_expired'), 'skipped', 'stale')
    expect(await countTo(request, same.email, 'Rezervace vypršela')).toBe(0)
  })

  test('moved twice before the worker ran: one e-mail, the latest, with the current time', async ({ request }) => {
    const customer = await newCustomer(request)
    const reception = await receptionClient(request)
    const { bookingId, slot } = await bookSomewhere(customer)
    const day = await dayOf(reception, slot.date, SQUASH)
    await deskMove(reception, bookingId, kurt(6), slotAt(day, freeHourOn(day, kurt(6))))
    const lastMinute = freeHourOn(day, kurt(5), slot.minute)
    await deskMove(reception, bookingId, kurt(5), slotAt(day, lastMinute))
    await sendMail()

    const rows = rowsOf(customer.profileId, 'booking_moved')
    expect(rows).toHaveLength(2)
    expectRow(rows[0] ?? ({} as never), 'skipped', 'stale')
    expectRow(rows[1] ?? ({} as never), 'sent')
    const mail = await onlyMail(request, customer.email, 'Rezervace přesunuta: ')
    expect(mail.Subject).toContain(mailStart({ date: slot.date, minute: lastMinute }, 'cs'))
    expect(mail.Text).toContain('Squash · Kurt 6')
  })

  test('a move across a price band says the new price (design §2.7, G-N5 moved)', async ({ request }) => {
    const customer = await newCustomer(request, { language: 'en' })
    const reception = await receptionClient(request)
    const { bookingId, slot } = await bookSomewhere(customer, { hours: [9, 12], weekdaysOnly: true })
    const day = await dayOf(reception, slot.date, SQUASH)
    const evening = [18, 19, 20].find(
      (hour) =>
        !day.bookings.some(
          ({ resourceId, startMinute, endMinute }) =>
            resourceId === kurt(5) && startMinute < H(hour + 1) && endMinute > H(hour),
        ),
    )
    const target = slotAt(day, H(evening ?? 18))
    const preview = await deskMove(reception, bookingId, kurt(5), target)
    expect(preview.toTotalMinor, 'the seeded bands differ').not.toBe(preview.fromTotalMinor)
    await sendMail()
    const mail = await onlyMail(request, customer.email, 'Booking moved: ')
    expect(mail.Text).toContain('New price: ')
  })

  test('a closure deleted, or a booking moved off it, before the worker ran: stale', async ({ request }) => {
    const admin = await adminClient(request)
    const reception = await receptionClient(request)
    const customer = await newCustomer(request)
    const { slot } = await bookSomewhere(customer)
    const closureBody = {
      resourceId: slot.resourceId,
      startsOn: slot.date,
      startsAtMinute: slot.minute,
      endsOn: slot.date,
      endsAtMinute: slot.minute + 60,
      reasonKind: 'repair',
      reason: 'QE zavřeno',
    }
    const closure = await admin.json<{ id: string }>('POST', '/resource-closures', 201, closureBody)
    expect((await admin.send('DELETE', `/resource-closures/${closure.id}`)).status()).toBe(204)
    await sendMail()
    expectRow(onlyRow(customer.profileId, 'resource_closure'), 'skipped', 'stale')

    const other = await newCustomer(request)
    const second = await bookSomewhere(other, { courts: [kurt(6)] })
    await admin.json('POST', '/resource-closures', 201, {
      ...closureBody,
      resourceId: second.slot.resourceId,
      startsOn: second.slot.date,
      endsOn: second.slot.date,
      startsAtMinute: second.slot.minute,
      endsAtMinute: second.slot.minute + 60,
    })
    const day = await dayOf(reception, second.slot.date, SQUASH)
    await deskMove(reception, second.bookingId, kurt(6), slotAt(day, freeHourOn(day, kurt(6), second.slot.minute)))
    await sendMail()
    expectRow(onlyRow(other.profileId, 'resource_closure'), 'skipped', 'stale')
  })

  test('a row older than 48 hours is too late, one younger still goes (design §2.3)', async ({ request }) => {
    const old = await newCustomer(request, { label: 'old' })
    const young = await newCustomer(request, { label: 'young' })
    await bookSomewhere(old)
    await bookSomewhere(young, { courts: [kurt(6)] })
    ageRow(onlyRow(old.profileId, 'booking_confirmed').id, 48.02)
    ageRow(onlyRow(young.profileId, 'booking_confirmed').id, 47.98)
    await sendMail()
    expectRow(onlyRow(old.profileId, 'booking_confirmed'), 'skipped', 'too_late')
    expect(await countTo(request, old.email)).toBe(0)
    expect(await countTo(request, young.email)).toBe(1)
  })
})

test.describe('a suspended centre (design §5.1, ADR-0033)', () => {
  test('its rows wait; on reactivation the young ones go and the old one is too late', async ({ request }) => {
    const platform = await platformApi(request)
    const sever = await platform.centre('sever')
    const young = await newCustomer(request, { slug: 'sever', language: 'en', label: 'sus-young' })
    const old = await newCustomer(request, { slug: 'sever', language: 'en', label: 'sus-old' })
    const elsewhere = await newCustomer(request, { label: 'sus-jih' })
    const tennis = { activityId: SEED.severTennis, courts: [SEED.severCourt1] }
    const youngBooking = await bookSomewhere(young, { ...tennis, days: [3, 6] })
    await bookSomewhere(old, tennis)
    await bookSomewhere(elsewhere)
    ageBooking(youngBooking.bookingId, 10)

    await platform.setStatus(sever.id, 'suspend')
    try {
      await sendMail()
      await withReminderLead('sever', 168, () => runTask('booking-reminders'))
      expect(rowsOf(young.profileId, 'booking_reminder')).toHaveLength(0)
      for (const customer of [young, old]) {
        const row = onlyRow(customer.profileId, 'booking_confirmed')
        expectRow(row, 'pending')
        expect(row.attempts, 'nothing is claimed').toBe(0)
        expect(await countTo(request, customer.email)).toBe(0)
      }
      expect(await countTo(request, elsewhere.email), 'another centre is not held back').toBe(1)
      ageRow(onlyRow(old.profileId, 'booking_confirmed').id, 49)
    } finally {
      await platform.setStatus(sever.id, 'reactivate')
    }

    await sendMail()
    expect(await countTo(request, young.email, 'Booking confirmed: ')).toBe(1)
    await withReminderLead('sever', 168, () => runTask('booking-reminders'))
    expect(rowsOf(young.profileId, 'booking_reminder'), 'active again, the sweep writes it').toHaveLength(1)
    expectRow(onlyRow(old.profileId, 'booking_confirmed'), 'skipped', 'too_late')
    expect(await countTo(request, old.email)).toBe(0)
  })
})

test.describe('centre-written text stays text (XC-19, §11.1)', () => {
  const SEVER = "(SELECT id FROM centre WHERE slug = 'sever')"

  test('skript: the seeded hostile name arrives as text, in From, in the HTML and in the plain part', async ({
    page,
    request,
  }) => {
    const customer = await newCustomer(request, { slug: 'skript', label: 'skript' })
    // The seed gives skript no catalogue, so its one e-mail is the status reminder: a desk-verified group of its own.
    psqlOwner(`
      WITH g AS (INSERT INTO pricing_customer_group (id, centre_id, name, sort_order, join_rule, validity_kind, updated_at)
        SELECT gen_random_uuid(), centre_id, 'QE Studenti ' || left(md5(random()::text), 6), 100, 'desk_verified', 'document', now()
        FROM customer_profile WHERE id = '${customer.profileId}' RETURNING id, centre_id)
      INSERT INTO pricing_group_membership (centre_id, group_id, customer_profile_id, source, valid_from, valid_until, updated_at)
      SELECT centre_id, id, '${customer.profileId}', 'desk_verified', now()::date, (now() + interval '13 days')::date, now() FROM g`)
    expect((await runTask('student-status-expiry')).code).toBe(0)
    await sendMail()

    const mail = await onlyMail(request, customer.email, 'Studentský status končí ')
    const name = 'Sportcentrum <script>alert(1)</script>'
    expect(mail.From.Name).toBe(name)
    expect(mail.Text).toContain(name)
    expect(mail.HTML).not.toContain('<script>')
    expect(mail.HTML).toContain('&lt;script&gt;')

    const dialogs = failOnDialog(page)
    await page.goto(mailViewUrl(mail.ID))
    await expect(page.getByText(name).first()).toBeVisible()
    expect(dialogs).toEqual([])
  })

  test('sever with a CRLF in its name, tags in the court and a broken contact: one From, one Subject, no Reply-To', async ({
    page,
    request,
  }) => {
    const [name, contact, court] = psql(
      `SELECT c.name, coalesce(s.contact_email, ''), r.name FROM centre c JOIN centre_site s ON s.centre_id = c.id
       JOIN catalogue_resource r ON r.id = '${SEED.severCourt1}' WHERE c.id = ${SEVER}`,
    ).split('|')
    const customer = await newCustomer(request, { slug: 'sever', language: 'en', label: 'crlf' })
    await bookSomewhere(customer, { activityId: SEED.severTennis, courts: [SEED.severCourt1] })
    try {
      psqlOwner(`UPDATE centre SET name = E'Hala "A" & <b>B</b>\\r\\nBcc: qe-evil@example.com' WHERE id = ${SEVER};
        UPDATE centre_site SET contact_email = E'not an address\\r\\nbcc: qe-evil@example.com' WHERE centre_id = ${SEVER};
        UPDATE catalogue_resource SET name = '<b>x</b>' WHERE id = '${SEED.severCourt1}';`)
      await sendMail()
    } finally {
      psqlOwner(`UPDATE centre SET name = '${name ?? ''}' WHERE id = ${SEVER};
        UPDATE centre_site SET contact_email = ${contact ? `'${contact}'` : 'NULL'} WHERE centre_id = ${SEVER};
        UPDATE catalogue_resource SET name = '${court ?? ''}' WHERE id = '${SEED.severCourt1}';`)
    }

    const mail = await onlyMail(request, customer.email, 'Booking confirmed: ')
    const headers = await mailHeaders(request, mail.ID)
    expect(headers.From).toHaveLength(1)
    expect(headers.Subject).toHaveLength(1)
    expect(headers.Bcc).toBeUndefined()
    expect(mail.From.Address).toBe('no-reply@bookthesport.test')
    expect(mail.From.Name).not.toMatch(/[\r\n]/)
    expect(mail.ReplyTo, 'a contact that is no address gives none').toEqual([])
    expect(mail.HTML).not.toContain('<b>')
    expect(mail.HTML).toContain('&lt;b&gt;x&lt;/b&gt;')
    expect(mail.Text).toContain('<b>x</b>')
    expect(await countTo(request, 'qe-evil@example.com')).toBe(0)
    await page.goto(mailViewUrl(mail.ID))
    expect(await page.locator('b').count()).toBe(0)
  })

  test('Czech in the headers: a name and a subject with diacritics decode whole (Review Focus 3)', async ({
    request,
  }) => {
    const [name] = psql(`SELECT name FROM centre WHERE id = ${SEVER}`).split('|')
    const customer = await newCustomer(request, { slug: 'sever', language: 'cs', label: 'hacek' })
    await bookSomewhere(customer, { activityId: SEED.severTennis, courts: [SEED.severCourt1] })
    try {
      psqlOwner(`UPDATE centre SET name = 'Šťastná hala – Žižkov' WHERE id = ${SEVER}`)
      await sendMail()
    } finally {
      psqlOwner(`UPDATE centre SET name = '${name ?? ''}' WHERE id = ${SEVER}`)
    }
    const mail = await onlyMail(request, customer.email, CONFIRMED_CS)
    expect(mail.From.Name).toBe('Šťastná hala – Žižkov')
    expect(mail.Subject).toMatch(/^Rezervace potvrzena: Tennis, /)
  })
})

test.describe('the watch e-mail (BKG-16, design §7.3, call 5)', () => {
  const watching = async (request: APIRequestContext) => {
    const reception = await receptionClient(request)
    const watcher = await newCustomer(request, { label: 'watch' })
    const evening = await soldOutEvening(reception)
    await watcher.client.json('PUT', '/booking/watches', 200, {
      activityId: NOHEJBAL,
      date: evening.date,
      part: 'evening',
    })
    return { reception, watcher, ...evening }
  }

  // The latest `sent` e-mail of the watcher, as `minutes` ago: the 15-minute window without waiting for it.
  const ageSent = (profileId: string, minutes: number) => {
    psqlOwner(`UPDATE notification_outbox SET sent_at = now() - interval '${String(minutes)} minutes'
      WHERE recipient_profile_id = '${profileId}' AND kind = 'watch_slot_free' AND status = 'sent'`)
  }

  // The limit has ended for the waiting row, without waiting for it.
  const limitEnds = (profileId: string) => {
    ageSent(profileId, 16)
    psqlOwner(`UPDATE notification_outbox SET send_after = now()
      WHERE recipient_profile_id = '${profileId}' AND kind = 'watch_slot_free' AND status = 'pending'`)
  }

  // A first time told 14 minutes ago and a second freed since: its row is waiting. Answers how to retake either.
  const secondWaiting = async (request: APIRequestContext) => {
    const { reception, watcher, day, courtId, bookingIds } = await watching(request)
    const [first, second] = bookingIds as [string, string]
    const panels = [await panelOf(reception, first), await panelOf(reception, second)] as const
    await cancelDesk(reception, [first])
    await sendMail()
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(1)
    ageSent(watcher.profileId, 14)
    await cancelDesk(reception, [second])
    await sendMail()
    const retake = (panel: (typeof panels)[number]) =>
      deskBook(reception, {
        activityId: NOHEJBAL,
        day,
        minute: panel.startMinute,
        minutes: panel.endMinute - panel.startMinute,
        courts: [courtId],
      })
    return {
      reception,
      watcher,
      bookingIds,
      retakeFirst: () => retake(panels[0]),
      retakeSecond: () => retake(panels[1]),
    }
  }

  const waitingRow = (profileId: string) => {
    const row = rowsOf(profileId, 'watch_slot_free')[1]
    if (!row) throw new Error('No second watch row')
    return row
  }

  test('a second time freed within 15 minutes waits for the limit, then is sent; past it, at once', async ({
    request,
  }) => {
    const { reception, watcher, bookingIds } = await secondWaiting(request)
    const waiting = waitingRow(watcher.profileId)
    expectRow(waiting, 'pending')
    expect(waiting.attempts, 'waiting uses no attempt').toBe(0)
    const left = new Date(waiting.sendAfter).getTime() - Date.now()
    expect(left).toBeGreaterThan(0)
    expect(left, 'until the limit ends: about a minute').toBeLessThanOrEqual(60_000)
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(1)

    await sendMail()
    expectRow(waitingRow(watcher.profileId), 'pending')
    expect(await countTo(request, watcher.email, 'Uvolnil se čas'), 'not before its time').toBe(1)

    limitEnds(watcher.profileId)
    await sendMail()
    expectRow(waitingRow(watcher.profileId), 'sent')
    expect(waitingRow(watcher.profileId).attempts).toBe(1)
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(2)

    // Past the limit: the next one goes at once.
    ageSent(watcher.profileId, 16)
    const third = bookingIds[2]
    if (third) {
      await cancelDesk(reception, [third])
      await sendMail()
      expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(3)
    }
  })

  test('the first time retaken meanwhile, the second still free: the watcher still hears of it', async ({
    request,
  }) => {
    const { watcher, retakeFirst } = await secondWaiting(request)
    await retakeFirst()
    limitEnds(watcher.profileId)
    await sendMail()
    expectRow(waitingRow(watcher.profileId), 'sent')
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(2)
  })

  test('the waiting time retaken before the limit ends: stale, nothing more is sent', async ({ request }) => {
    const { watcher, retakeSecond } = await secondWaiting(request)
    await retakeSecond()
    limitEnds(watcher.profileId)
    await sendMail()
    expectRow(waitingRow(watcher.profileId), 'skipped', 'stale')
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(1)
  })

  test('a time taken again before the worker ran is stale; a removed watch is stale', async ({ request }) => {
    const { reception, watcher, day, courtId, bookingIds, date } = await watching(request)
    const [first] = bookingIds
    const cancelled = await panelOf(reception, first ?? '')
    await cancelDesk(reception, [first ?? ''])
    await deskBook(reception, {
      activityId: NOHEJBAL,
      day,
      minute: cancelled.startMinute,
      minutes: cancelled.endMinute - cancelled.startMinute,
      courts: [courtId],
    })
    await sendMail()
    expectRow(onlyRow(watcher.profileId, 'watch_slot_free'), 'skipped', 'stale')
    expect(await countTo(request, watcher.email)).toBe(0)

    // A free time again, and the customer stopped watching before the worker ran.
    const watches = psql(
      `SELECT id FROM booking_watch WHERE customer_profile_id = '${watcher.profileId}' AND date = '${date}'`,
    )
    await cancelDesk(reception, [bookingIds[1] ?? ''])
    expect((await watcher.client.send('DELETE', `/booking/watches/${watches}`)).status()).toBe(204)
    await sendMail()
    expect(await countTo(request, watcher.email), 'nobody is told about a day they stopped watching').toBe(0)
  })

  test('moved out and back: the first freeing is stale once it is taken again, a later cancel still tells', async ({
    request,
  }) => {
    const { reception, watcher, bookingIds, day } = await watching(request)
    const [first] = bookingIds
    const before = await panelOf(reception, first ?? '')
    const courtId = before.resource.id

    // Out of the evening and back in, before any worker run: the time is taken at send time.
    await deskMove(reception, first ?? '', courtId, slotAt(day, H(10)))
    await deskMove(reception, first ?? '', courtId, slotAt(day, before.startMinute))
    await sendMail()
    expectRow(onlyRow(watcher.profileId, 'watch_slot_free'), 'skipped', 'stale')
    expect(await countTo(request, watcher.email)).toBe(0)

    // Out again, with a worker run: told. Back, then cancelled past the limit: told again (the defect §7.3 fixed).
    await deskMove(reception, first ?? '', courtId, slotAt(day, H(10)))
    await sendMail()
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(1)
    await deskMove(reception, first ?? '', courtId, slotAt(day, before.startMinute))
    ageSent(watcher.profileId, 16)
    await cancelDesk(reception, [first ?? ''])
    await sendMail()
    expect(await countTo(request, watcher.email, 'Uvolnil se čas')).toBe(2)
  })
})

test.describe('the reminder sweep (design §2.6, Review Focus 5)', () => {
  test('turned off in the profile: no row; a lead changed afterwards: no second reminder', async ({ request }) => {
    const optedOut = await newCustomer(request, { label: 'off' })
    const due = await newCustomer(request, { label: 'on' })
    const a = await bookSomewhere(optedOut, { days: [3, 6] })
    const b = await bookSomewhere(due, { days: [3, 6], courts: [kurt(6)] })
    ageBooking(a.bookingId, 10)
    ageBooking(b.bookingId, 10)
    await optedOut.client.json('PATCH', '/me/profile', 200, { reminderEmails: false })

    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    await sendMail()
    expect(rowsOf(optedOut.profileId, 'booking_reminder')).toHaveLength(0)
    expect(await countTo(request, due.email, 'Připomínka: ')).toBe(1)

    await withReminderLead('jih', 167, () => runTask('booking-reminders'))
    await sendMail()
    expect(await countTo(request, due.email, 'Připomínka: '), 'one reminder per start').toBe(1)
  })

  test('just booked inside the lead: none; moved earlier: one for the new start; lead 0: none', async ({ request }) => {
    const reception = await receptionClient(request)
    const fresh = await newCustomer(request, { label: 'fresh' })
    await bookSomewhere(fresh, { days: [3, 6] })
    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    expect(rowsOf(fresh.profileId, 'booking_reminder'), 'the confirmation has it').toHaveLength(0)

    const off = await newCustomer(request, { label: 'lead0' })
    const zero = await bookSomewhere(off, { days: [3, 6], courts: [kurt(6)] })
    ageBooking(zero.bookingId, 10)
    await withReminderLead('jih', 0, () => runTask('booking-reminders'))
    expect(rowsOf(off.profileId, 'booking_reminder'), 'lead 0 is off').toHaveLength(0)

    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    const first = onlyRow(off.profileId, 'booking_reminder')
    const day = await dayOf(reception, zero.slot.date, SQUASH)
    await deskMove(reception, zero.bookingId, kurt(6), slotAt(day, freeHourOn(day, kurt(6), zero.slot.minute)))
    ageBooking(zero.bookingId, 10)
    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    const rows = rowsOf(off.profileId, 'booking_reminder')
    expect(rows.length, 'the new start has its own row').toBe(2)
    await sendMail()
    const after = rowsOf(off.profileId, 'booking_reminder')
    expectRow(after.find(({ id }) => id === first.id) ?? ({} as never), 'skipped', 'stale')
    expect(await countTo(request, off.email, 'Připomínka: ')).toBe(1)
  })
})

test.describe('the mail server fails (design §5.2)', () => {
  test('closed port: non-zero exit, no attempt burned, nothing logged about the mail; it goes when the port is back', async ({
    request,
  }) => {
    const customer = await newCustomer(request, { label: 'closed' })
    const { orderId } = await bookSomewhere(customer)
    const before = Date.now()
    const { code, output } = await runTask('notifications-send', { SMTP_PORT: '1' })
    expect(code, 'the scheduler sees the failed run').not.toBe(0)
    const row = onlyRow(customer.profileId, 'booking_confirmed')
    expectRow(row, 'pending')
    expect(row.attempts, 'an outage burns no attempts').toBe(0)
    expect(new Date(row.sendAfter).getTime()).toBeGreaterThan(before)
    expectNoPersonalData(output, customer)
    expect(output).not.toContain(orderId)

    // The booking did not notice.
    const order = await customer.client.json<{ bookings: { status: string }[] }>('GET', `/me/orders/${orderId}`, 200)
    expect(order.bookings[0]?.status).toBe('confirmed_unpaid')

    psqlOwner(`UPDATE notification_outbox SET send_after = now() WHERE id = '${row.id}'`)
    await sendMail()
    expectRow(onlyRow(customer.profileId, 'booking_confirmed'), 'sent')
    expect(await countTo(request, customer.email)).toBe(1)
  })

  test("451 from a real server: back to pending with backoff, attempt counted, the server's words not logged", async ({
    request,
  }) => {
    const customer = await newCustomer(request, { label: 'greylist' })
    await bookSomewhere(customer)
    const { port, server } = await refusingSmtp((address) => `451 4.7.1 ${address} greylisted, try later`)
    try {
      const before = Date.now()
      const { code, output } = await runTask('notifications-send', { SMTP_PORT: String(port) })
      expect(code, 'a temporary failure is not a failed run').toBe(0)
      const row = onlyRow(customer.profileId, 'booking_confirmed')
      expectRow(row, 'pending')
      expect(row.attempts).toBe(1)
      const backoff = new Date(row.sendAfter).getTime() - before
      expect(backoff).toBeGreaterThan(4 * 60_000)
      expect(backoff).toBeLessThan(6 * 60_000)
      expect(output).toContain('NOTIFICATION_FAILED')
      expect(output).toContain(row.id)
      expectNoPersonalData(output, customer)
      expect(output).not.toContain('greylisted')

      // The last attempt: retries are used up.
      psqlOwner(`UPDATE notification_outbox SET attempts = 4, send_after = now() WHERE id = '${row.id}'`)
      await runTask('notifications-send', { SMTP_PORT: String(port) })
      expectRow(onlyRow(customer.profileId, 'booking_confirmed'), 'failed', 'retries_exhausted')
    } finally {
      server.close()
    }
    expect(await countTo(request, customer.email)).toBe(0)
  })

  test('550 from a real server: failed for good on the first try, the address not logged', async ({ request }) => {
    const customer = await newCustomer(request, { label: 'reject' })
    await bookSomewhere(customer)
    const { port, server } = await refusingSmtp((address) => `550 5.1.1 ${address} user unknown`)
    try {
      const { code, output } = await runTask('notifications-send', { SMTP_PORT: String(port) })
      expect(code).toBe(0)
      const row = onlyRow(customer.profileId, 'booking_confirmed')
      expectRow(row, 'failed', 'rejected')
      expect(row.attempts).toBe(1)
      expect(output).toContain('"responseCode":550')
      expectNoPersonalData(output, customer)
      expect(output).not.toContain('user unknown')
    } finally {
      server.close()
    }
  })
})

test.describe('the less travelled paths (design §2.2, §2.3, §2.7)', () => {
  test('two courts, one cancelled before the worker ran: the live one only, one code, no price line', async ({
    request,
  }) => {
    const customer = await newCustomer(request)
    const { bookingIds } = await bookSomewhere(customer, { courts: [kurt(5), kurt(6)] })
    await cancelMine(customer, bookingIds[0] ?? '')
    await sendMail()
    const mail = await onlyMail(request, customer.email, CONFIRMED_CS)
    expect(mail.Text).toContain('Squash · Kurt 6')
    expect(mail.Text).not.toContain('Squash · Kurt 5')
    expect(mail.Text, "the order's total would be wrong").not.toContain('Cena')
    expect(mail.Inline).toHaveLength(1)
  })

  test('two courts at one start: one reminder with both codes; cancelled before the worker ran: stale', async ({
    request,
  }) => {
    const both = await newCustomer(request, { label: 'both' })
    const order = await bookSomewhere(both, { courts: [kurt(5), kurt(6)], days: [3, 6] })
    for (const id of order.bookingIds) ageBooking(id, 10)
    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    await sendMail()
    const mail = await onlyMail(request, both.email, 'Připomínka: ')
    expect(mail.Inline).toHaveLength(2)

    const gone = await newCustomer(request, { label: 'gone' })
    const single = await bookSomewhere(gone, { days: [3, 6] })
    ageBooking(single.bookingId, 10)
    await withReminderLead('jih', 168, () => runTask('booking-reminders'))
    await cancelMine(gone, single.bookingId)
    await sendMail()
    expectRow(onlyRow(gone.profileId, 'booking_reminder'), 'skipped', 'stale')
    expect(await countTo(request, gone.email, 'Připomínka: ')).toBe(0)
  })

  test('two courts expired: one e-mail naming both; a hold let go by the customer: none', async ({ request }) => {
    const customer = await newCustomer(request, { label: 'exp2' })
    const { held } = await holdSomewhere(customer, { courts: [kurt(5), kurt(6)] })
    psqlOwner(`UPDATE booking SET hold_expires_at = now() - interval '1 minute' WHERE order_id = '${held.orderId}'`)
    expect((await runTask('booking-holds-expire')).code).toBe(0)
    await sendMail()
    const mail = await onlyMail(request, customer.email, 'Rezervace vypršela: ')
    expect(mail.Text).toContain('Squash · Kurt 5')
    expect(mail.Text).toContain('Squash · Kurt 6')

    const leaver = await newCustomer(request, { label: 'leave' })
    const released = await holdSomewhere(leaver)
    expect(
      (await leaver.client.send('DELETE', `/bookings/orders/${released.held.orderId}/hold`)).status(),
    ).toBeLessThan(300)
    await sendMail()
    expect(rowsOf(leaver.profileId)).toHaveLength(0)
    expect(await countTo(request, leaver.email)).toBe(0)
  })

  test('the desk cancels with a fee: the fee; the admin waives it: no fee line (BKG-6, spec §2.2)', async ({
    request,
  }) => {
    const admin = await adminClient(request)
    const reception = await receptionClient(request)
    const charged = await newCustomer(request, { label: 'charged' })
    const waived = await newCustomer(request, { label: 'waived' })
    const a = await bookSomewhere(charged)
    const b = await bookSomewhere(waived, { courts: [kurt(6)] })
    for (const { bookingId } of [a, b]) {
      shiftIntoFeeWindow(bookingId)
      ageBooking(bookingId, 3)
    }
    const panelA = await panelOf(reception, a.bookingId)
    expect(panelA.actions.cancel.feeMinor).toBeGreaterThan(0)
    await reception.json('POST', `/reception/bookings/${a.bookingId}/cancel`, 200, {
      expectedFeeMinor: panelA.actions.cancel.feeMinor,
      expectedVersion: panelA.version,
    })
    const panelB = await panelOf(admin, b.bookingId)
    await admin.json('POST', `/reception/bookings/${b.bookingId}/cancel`, 200, {
      expectedFeeMinor: panelB.actions.cancel.feeMinor,
      expectedVersion: panelB.version,
      waiveFee: true,
    })
    await sendMail()
    expect((await onlyMail(request, charged.email, 'Rezervace zrušena: ')).Text).toContain('Storno poplatek: ')
    expect((await onlyMail(request, waived.email, 'Rezervace zrušena: ')).Text).not.toContain('Storno poplatek')
  })

  test('every court paid: "Zaplaceno", no amount to pay at reception (design §2.7)', async ({ request }) => {
    const customer = await newCustomer(request, { label: 'paid' })
    const { bookingId } = await bookSomewhere(customer)
    psqlOwner(`UPDATE booking SET status = 'confirmed_paid' WHERE id = '${bookingId}'`)
    await sendMail()
    const mail = await onlyMail(request, customer.email, CONFIRMED_CS)
    expect(mail.Text).toContain('Zaplaceno')
    expect(mail.Text).not.toContain('zaplatíte na recepci')
  })

  test('a watcher blocked online is not told; an expired hold tells the watcher once per order (ADR-0064, §7.3)', async ({
    request,
  }) => {
    const admin = await adminClient(request)
    const reception = await receptionClient(request)
    const evening = await soldOutEvening(reception)
    const blocked = await newCustomer(request, { label: 'blocked' })
    const told = await newCustomer(request, { label: 'told' })
    for (const watcher of [blocked, told]) {
      await watcher.client.json('PUT', '/booking/watches', 200, {
        activityId: NOHEJBAL,
        date: evening.date,
        part: 'evening',
      })
    }
    await admin.json('PUT', `/customers/${blocked.profileId}/block`, 200, { reason: 'QE blok' })
    await cancelDesk(reception, [evening.bookingIds[0] ?? ''])
    await sendMail()
    expectRow(onlyRow(blocked.profileId, 'watch_slot_free'), 'skipped', 'stale')
    expect(await countTo(request, blocked.email)).toBe(0)
    expect(await countTo(request, told.email, 'Uvolnil se čas')).toBe(1)

    // Taken again by a hold that then expires: the order's form of the key.
    psqlOwner(`UPDATE notification_outbox SET sent_at = now() - interval '16 minutes'
      WHERE recipient_profile_id = '${told.profileId}' AND kind = 'watch_slot_free' AND status = 'sent'`)
    const booker = await newCustomer(request, { label: 'holder' })
    const startsAt = slotAt(evening.day, H(17))
    const held = await booker.client.json<{ orderId: string }>('POST', '/bookings', 201, {
      activityId: NOHEJBAL,
      items: [{ resourceId: evening.courtId, startsAt, minutes: 60 }],
    })
    psqlOwner(`UPDATE booking SET hold_expires_at = now() - interval '1 minute' WHERE order_id = '${held.orderId}'`)
    expect((await runTask('booking-holds-expire')).code).toBe(0)
    await sendMail()
    expect(await countTo(request, told.email, 'Uvolnil se čas')).toBe(2)
    expect(
      rowsOf(told.profileId, 'watch_slot_free')
        .map(({ dedupeKey }) => dedupeKey)
        .at(-1),
    ).toContain(':order:')
  })
})

const expectNoPersonalData = (output: string, customer: Customer) => {
  expect(output).not.toContain(customer.email)
  expect(output).not.toContain('Notifikace')
  expect(output).not.toMatch(/Rezervace potvrzena|Booking confirmed/)
}

test('no personal data in any worker log, in a run that sends (NFR-11)', async ({ request }) => {
  const customer = await newCustomer(request, { label: 'logs' })
  const { bookingId } = await bookSomewhere(customer)
  const { qrToken } = await customer.client.json<{ qrToken: string }>('GET', `/me/bookings/${bookingId}`, 200)
  const { output } = await sendMail()
  expectNoPersonalData(output, customer)
  expect(output).not.toContain(qrToken)
  expect(output).toContain('NOTIFICATIONS_SENT')
})
