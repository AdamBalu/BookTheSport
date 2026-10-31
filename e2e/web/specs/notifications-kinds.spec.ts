import { expect, test } from '@playwright/test'

import { addDays, centreToday } from '../support/catalogue.ts'
import { psqlOwner } from '../support/db.ts'
import { type FullMail, mailHeaders, mailPart, onlyMail } from '../support/mailpit.ts'
import {
  adminClient,
  ageBooking,
  bookSomewhere,
  cancelMine,
  deleteCustomers,
  expectRow,
  freeHourOn,
  holdSomewhere,
  kurt,
  type Language,
  mailDay,
  mailSpan,
  mailStart,
  myBooking,
  needsThrowawayDatabase,
  newCustomer,
  NOHEJBAL,
  onlyRow,
  parseIcs,
  receptionClient,
  runTask,
  scanInlineQr,
  sendMail,
  shiftIntoFeeWindow,
  soldOutEvening,
  SQUASH,
  withReminderLead,
} from '../support/notifications.ts'
import { cancelDesk, type Day, dayOf, panelOf, previewMove, slotAt } from '../support/reception.ts'

// NOT-1, NOT-3, RES-7, BKG-16, CHK-1 and STU-2 on the real stack: each e-mail kind in both languages, from its real
// cause through the real worker and real SMTP to Mailpit, per the binding copy of design §2.7.

const LANGUAGES: readonly Language[] = ['cs', 'en']

// One language's words of the e-mail under test, in §2.7's order.
const COPY = {
  cs: {
    hello: 'Dobrý den,',
    confirmed: 'Rezervace potvrzena: ',
    confirmedHeading: 'Rezervace je potvrzená',
    price: (total: string) => `Cena ${total} · zaplatíte na recepci`,
    myBookings: 'Moje rezervace',
    code: 'Kód rezervace',
    reminder: 'Připomínka: ',
    reminderHeading: 'Připomínáme vaši rezervaci',
    reminderCaption: 'Připomínky můžete vypnout v profilu.',
    cancelled: 'Rezervace zrušena: ',
    cancelledHeading: 'Rezervace je zrušená',
    fee: 'Storno poplatek: ',
    bookAgain: 'Rezervovat znovu',
    moved: 'Rezervace přesunuta: ',
    movedHeading: 'Rezervace je přesunutá',
    now: 'Nově',
    was: 'Původně',
    codeStays: 'Kód zůstává stejný.',
    expired: 'Rezervace vypršela: ',
    expiredHeading: 'Rezervace vypršela',
    expiredBody: 'Rezervaci se nepodařilo včas dokončit, proto jsme čas uvolnili.',
    book: 'Rezervovat',
    closure: 'Kurt bude zavřený: ',
    closureHeading: 'Kurt bude v čase vaší rezervace zavřený',
    closureBody: 'Rezervace zůstává platná. Recepce ji přesune, nebo zruší bez poplatku.',
    reception: 'Recepce: ',
    watch: 'Uvolnil se čas: ',
    watchHeading: 'V hlídaném čase se něco uvolnilo',
    watchBody: 'Termín tím nedržíme: kdo dřív rezervuje, ten hraje.',
    evening: 'večer',
    student: 'Studentský status končí ',
    studentBody: 'Prodloužíte ho na recepci.',
  },
  en: {
    hello: 'Hello,',
    confirmed: 'Booking confirmed: ',
    confirmedHeading: 'Your booking is confirmed',
    price: (total: string) => `Price ${total} · pay at reception`,
    myBookings: 'My bookings',
    code: 'Booking code',
    reminder: 'Reminder: ',
    reminderHeading: 'A reminder of your booking',
    reminderCaption: 'You can turn reminders off in your profile.',
    cancelled: 'Booking cancelled: ',
    cancelledHeading: 'Your booking is cancelled',
    fee: 'Cancellation fee: ',
    bookAgain: 'Book again',
    moved: 'Booking moved: ',
    movedHeading: 'Your booking has moved',
    now: 'Now',
    was: 'Was',
    codeStays: 'The code stays the same.',
    expired: 'Booking expired: ',
    expiredHeading: 'Your booking expired',
    expiredBody: "The booking wasn't completed in time, so the time was released.",
    book: 'Book',
    closure: 'Court closed: ',
    closureHeading: 'The court will be closed during your booking',
    closureBody: 'Your booking stays valid. Reception will move it, or cancel it free of charge.',
    reception: 'Reception: ',
    watch: 'A time opened up: ',
    watchHeading: 'A time opened up while you were watching',
    watchBody: 'Watching does not hold a time: whoever books first plays.',
    evening: 'in the evening',
    student: 'Your student status ends on ',
    studentBody: 'You can renew it at reception.',
  },
} as const

// The same facts in the plain text and in the HTML (images off, Review Focus 4).
const expectBothParts = (mail: FullMail, lines: readonly string[]) => {
  for (const line of lines) {
    expect(mail.Text, `text part: ${line}`).toContain(line)
    expect(mail.HTML.replace(/&#39;/g, "'").replace(/&#x27;/g, "'"), `HTML part: ${line}`).toContain(line)
  }
}

const jihLook = (mail: FullMail) => {
  expect(mail.From).toEqual({ Name: 'Sportcentrum Jih', Address: 'no-reply@bookthesport.test' })
  expect(mail.ReplyTo.map(({ Address }) => Address)).toEqual(['recepce@sportcentrum-jih.cz'])
}

// No customer name anywhere (design §2.4): every spec customer is "QE Notifikace".
const expectNoName = (mail: FullMail) => {
  expect(`${mail.Subject} ${mail.Text} ${mail.HTML}`).not.toMatch(/Notifikace/)
}

test.describe('every e-mail kind, in both languages', () => {
  test.beforeEach(needsThrowawayDatabase)
  test.afterAll(({ request }) => deleteCustomers(request))

  for (const language of LANGUAGES) {
    const copy = COPY[language]

    test(`confirmed (${language}): court, price, QR that scans to the token, .ics (NOT-1, CHK-1)`, async ({
      page,
      request,
    }) => {
      const customer = await newCustomer(request, { language })
      const { bookingId, slot, totalMinor } = await bookSomewhere(customer)
      expect(onlyRow(customer.profileId, 'booking_confirmed').language).toBe(language)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.confirmed)
      expect(mail.Subject).toBe(`${copy.confirmed}Squash, ${mailStart(slot, language)}`)
      jihLook(mail)
      expectNoName(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.confirmedHeading,
        'Squash · Kurt 5',
        mailSpan(slot, language),
        copy.price(priced(totalMinor, language)),
        copy.myBookings,
      ])
      expect(mail.HTML, 'the code has its caption').toContain(copy.code)
      expect(mail.Text).not.toContain('cid:')
      expect(mail.HTML).toContain(`/bookings/${bookingId}`)

      expect(mail.Inline.map(({ ContentType }) => ContentType)).toEqual(['image/png'])
      const { qrToken } = await myBooking(customer, bookingId)
      expect(qrToken).toBeTruthy()
      const scanned = await scanInlineQr(page, request, mail.ID, mail.Inline[0]?.PartID ?? '')
      expect(scanned, 'the QR scans to the booking token').toBe(qrToken)
      expect(mail.HTML + mail.Text, 'the token itself is only in the image').not.toContain(qrToken ?? '')

      const reception = await receptionClient(request)
      const found = await reception.json<{ bookings?: { id: string }[]; id?: string }>(
        'POST',
        '/reception/check-ins/lookup',
        200,
        { qr: scanned },
      )
      expect(JSON.stringify(found), 'the desk finds the booking by the scanned code').toContain(bookingId)

      expect(mail.Attachments.map(({ FileName }) => FileName)).toEqual(['booking.ics'])
      expect(mail.Attachments[0]?.ContentType).toBe('text/calendar')
      const raw = (await mailPart(request, mail.ID, mail.Attachments[0]?.PartID ?? '')).toString('utf8')
      for (const line of raw.split('\r\n'))
        expect(Buffer.byteLength(line), 'RFC 5545 folds at 75 octets').toBeLessThanOrEqual(75)
      const ics = parseIcs(raw)
      expect(ics.lines).toContain('BEGIN:VCALENDAR')
      expect(ics.lines).toContain('END:VCALENDAR')
      expect(ics.events).toHaveLength(1)
      const event = ics.events[0]
      expect(event?.summary).toContain('Squash')
      expect(event?.summary).toContain('Kurt 5')
      expect((event?.end.getTime() ?? 0) - (event?.start.getTime() ?? 0)).toBe(3_600_000)
      expect(event?.location, 'a comma survives the escaping').toContain('Jižní 1234/5, 639 00 Brno')

      const own = await customer.client.send('GET', `/me/bookings/${bookingId}/calendar.ics`)
      const ownEvent = parseIcs(await own.text()).events[0]
      expect(event?.uid, 'the same UID as the calendar download').toBe(ownEvent?.uid)
      expect(event?.start.getTime()).toBe(ownEvent?.start.getTime())

      const headers = await mailHeaders(request, mail.ID)
      expect(headers['Auto-Submitted']).toEqual(['auto-generated'])
      expect(headers['List-Unsubscribe']).toBeUndefined()
      expect(mail.MessageID).toBe(`${onlyRow(customer.profileId, 'booking_confirmed').id}@bookthesport.test`)
    })

    test(`two courts (${language}): one e-mail, two codes, one .ics with both (booking §18.6)`, async ({
      page,
      request,
    }) => {
      const customer = await newCustomer(request, { language })
      const { bookingIds, slot } = await bookSomewhere(customer, { courts: [kurt(5), kurt(6)] })
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.confirmed)
      expect(mail.Subject, 'several courts: the subject names no activity').toBe(
        `${copy.confirmed}${mailStart(slot, language)}`,
      )
      expectBothParts(mail, ['Squash · Kurt 5', 'Squash · Kurt 6'])
      expect(mail.HTML).toContain(`${copy.code} · Kurt 5`)
      expect(mail.HTML).toContain(`${copy.code} · Kurt 6`)
      expect(mail.HTML).toMatch(/\/bookings"/)

      expect(mail.Inline).toHaveLength(2)
      const scanned: string[] = []
      for (const { PartID } of mail.Inline) scanned.push(await scanInlineQr(page, request, mail.ID, PartID))
      const tokens = await Promise.all(bookingIds.map(async (id) => (await myBooking(customer, id)).qrToken))
      expect(scanned.toSorted()).toEqual(tokens.toSorted())

      expect(mail.Attachments.map(({ FileName }) => FileName)).toEqual(['order.ics'])
      const ics = parseIcs((await mailPart(request, mail.ID, mail.Attachments[0]?.PartID ?? '')).toString('utf8'))
      expect(ics.events.map(({ summary }) => summary).toSorted()).toEqual(
        expect.arrayContaining([expect.stringContaining('Kurt 5'), expect.stringContaining('Kurt 6')]),
      )
    })

    test(`reminder (${language}): the sweep's row, its QR and the caption (NOT-1)`, async ({ page, request }) => {
      const admin = await adminClient(request)
      const rules = await admin.json<{ reminderLeadHours: number }>('GET', '/booking/rules', 200)
      expect(rules.reminderLeadHours, 'the seeded lead').toBe(24)
      const customer = await newCustomer(request, { language })
      // A booking a week ahead, made long ago by the row's clock, inside a lead of 168 h: the one due reminder.
      const { bookingId, slot } = await bookSomewhere(customer, { days: [3, 6] })
      ageBooking(bookingId, 10)
      expect((await withReminderLead('jih', 168, () => runTask('booking-reminders'))).code).toBe(0)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.reminder)
      expect(mail.Subject).toBe(`${copy.reminder}Squash, ${mailStart(slot, language)}`)
      jihLook(mail)
      expectNoName(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.reminderHeading,
        'Squash · Kurt 5',
        mailSpan(slot, language),
        copy.reminderCaption,
      ])
      expect(mail.Attachments).toHaveLength(0)
      const { qrToken } = await myBooking(customer, bookingId)
      expect(await scanInlineQr(page, request, mail.ID, mail.Inline[0]?.PartID ?? '')).toBe(qrToken)

      // A repeated sweep writes nothing: the key carries the start.
      expect((await withReminderLead('jih', 168, () => runTask('booking-reminders'))).code).toBe(0)
      expectRow(onlyRow(customer.profileId, 'booking_reminder'), 'sent')
    })

    test(`cancelled, free (${language}): no fee line, no refund promise (NOT-1)`, async ({ request }) => {
      const customer = await newCustomer(request, { language })
      const { bookingId, slot } = await bookSomewhere(customer)
      await cancelMine(customer, bookingId)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.cancelled)
      expect(mail.Subject).toBe(`${copy.cancelled}Squash, ${mailStart(slot, language)}`)
      jihLook(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.cancelledHeading,
        'Squash · Kurt 5',
        mailSpan(slot, language),
        copy.bookAgain,
      ])
      expect(mail.Text).not.toContain(copy.fee)
      expect(mail.HTML).toContain(`/book/${SQUASH}?date=${slot.date}`)
      expect(mail.Inline).toHaveLength(0)
      expect(mail.Attachments).toHaveLength(0)
      expect(mail.Text).not.toMatch(/vrác|refund/i)
    })

    test(`cancelled with a fee (${language}): the fee that was charged (BKG-6, NOT-1)`, async ({ request }) => {
      const customer = await newCustomer(request, { language })
      const { bookingId } = await bookSomewhere(customer)
      // Inside the fee window: no api puts a booking at a chosen near time, and the hour of the run decides what is open.
      shiftIntoFeeWindow(bookingId)
      ageBooking(bookingId, 3)
      const { cancellation } = await myBooking(customer, bookingId)
      expect(cancellation?.feeMinor, 'jih: 25 % or more inside 24 h').toBeGreaterThan(0)
      await cancelMine(customer, bookingId)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.cancelled)
      expectBothParts(mail, [copy.cancelledHeading, `${copy.fee}${priced(cancellation?.feeMinor ?? 0, language)}`])
      expect(onlyRow(customer.profileId, 'booking_cancelled').payload.feeMinor).toBe(cancellation?.feeMinor)
    })

    test(`moved by the desk (${language}): now, was, same code, same UID (NOT-1)`, async ({ page, request }) => {
      const customer = await newCustomer(request, { language })
      const reception = await receptionClient(request)
      const { bookingId, slot } = await bookSomewhere(customer)
      const before = await myBooking(customer, bookingId)
      const panel = await panelOf(reception, bookingId)
      const day: Day = await dayOf(reception, slot.date, SQUASH)
      const minute = freeHourOn(day, kurt(6))
      const target = { resourceId: kurt(6), startsAt: slotAt(day, minute) }
      const preview = await previewMove(reception, bookingId, target.resourceId, target.startsAt)
      expect(preview.allowed).toBe(true)
      await reception.json('POST', `/reception/bookings/${bookingId}/move`, 200, {
        ...target,
        expectedFingerprint: preview.fingerprint,
        expectedVersion: panel.version,
      })
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.moved)
      expect(mail.Subject).toBe(`${copy.moved}Squash, ${mailStart({ date: slot.date, minute }, language)}`)
      jihLook(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.movedHeading,
        copy.now,
        'Squash · Kurt 6',
        copy.was,
        'Squash · Kurt 5',
        copy.myBookings,
      ])
      expect(mail.HTML).toContain(copy.codeStays)
      expect(await scanInlineQr(page, request, mail.ID, mail.Inline[0]?.PartID ?? '')).toBe(before.qrToken)

      const ics = parseIcs((await mailPart(request, mail.ID, mail.Attachments[0]?.PartID ?? '')).toString('utf8'))
      const confirmed = await onlyMail(request, customer.email, copy.confirmed)
      const first = parseIcs(
        (await mailPart(request, confirmed.ID, confirmed.Attachments[0]?.PartID ?? '')).toString('utf8'),
      )
      expect(ics.events[0]?.uid, 'a calendar updates the event').toBe(first.events[0]?.uid)
      expect(ics.events[0]?.summary).toContain('Kurt 6')
    })

    test(`expired hold (${language}): the court line and the way back to the picker (NOT-1)`, async ({ request }) => {
      const customer = await newCustomer(request, { language })
      const { held, slot } = await holdSomewhere(customer)
      psqlOwner(`UPDATE booking SET hold_expires_at = now() - interval '1 minute' WHERE order_id = '${held.orderId}'`)
      expect((await runTask('booking-holds-expire')).code).toBe(0)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.expired)
      expect(mail.Subject).toBe(`${copy.expired}Squash, ${mailStart(slot, language)}`)
      jihLook(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.expiredHeading,
        'Squash · Kurt 5',
        mailSpan(slot, language),
        copy.expiredBody,
        copy.book,
      ])
      expect(mail.HTML).toContain(`/book/${SQUASH}?date=${slot.date}`)
    })

    test(`closure (${language}): one e-mail per booking, the staff reason stays out (RES-7)`, async ({ request }) => {
      const customer = await newCustomer(request, { language })
      const admin = await adminClient(request)
      const { slot } = await bookSomewhere(customer)
      const reason = `QE důvod ${String(Date.now())}`
      const closure = await admin.json<{ id: string }>('POST', '/resource-closures', 201, {
        resourceId: slot.resourceId,
        startsOn: slot.date,
        startsAtMinute: slot.minute,
        endsOn: slot.date,
        endsAtMinute: slot.minute + 60,
        reasonKind: 'repair',
        reason,
      })
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.closure)
      expect(mail.Subject).toBe(`${copy.closure}Squash, ${mailStart(slot, language)}`)
      jihLook(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.closureHeading,
        'Squash · Kurt 5',
        mailSpan(slot, language),
        copy.closureBody,
        copy.reception,
        'recepce@sportcentrum-jih.cz',
      ])
      expect(mail.Text + mail.HTML).not.toContain(reason)
      expect((await admin.send('DELETE', `/resource-closures/${closure.id}`)).status()).toBe(204)
    })

    test(`watch (${language}): the day, the part, no promise to hold it (BKG-16)`, async ({ request }) => {
      const reception = await receptionClient(request)
      const watcher = await newCustomer(request, { language })
      const { date, bookingIds } = await soldOutEvening(reception)
      await watcher.client.json('PUT', '/booking/watches', 200, { activityId: NOHEJBAL, date, part: 'evening' })
      await cancelDesk(reception, bookingIds)
      await sendMail()

      const mail = await onlyMail(request, watcher.email, copy.watch)
      expect(mail.Subject).toBe(`${copy.watch}Nohejbal, ${mailDay(date, language)}`)
      jihLook(mail)
      expectBothParts(mail, [
        copy.hello,
        copy.watchHeading,
        `Nohejbal, ${mailDay(date, language)} ${copy.evening}.`,
        copy.watchBody,
        copy.book,
      ])
      expect(mail.HTML, 'the link opens the day').toContain(`/book/${NOHEJBAL}?date=${date}`)
    })

    test(`student status (${language}): the sweep's row, the end date, renew at reception (STU-2, plan P1)`, async ({
      request,
    }) => {
      const customer = await newCustomer(request, { language })
      const admin = await adminClient(request)
      const validUntil = addDays(centreToday(), 13)
      await admin.json('POST', `/customers/${customer.profileId}/group-memberships`, 201, {
        groupId: STUDENT_GROUP,
        validUntil,
      })
      expect((await runTask('student-status-expiry')).code).toBe(0)
      await sendMail()

      const mail = await onlyMail(request, customer.email, copy.student)
      jihLook(mail)
      expectNoName(mail)
      expectBothParts(mail, [copy.hello, copy.studentBody])
      expect(mail.Inline).toHaveLength(0)
    })
  }
})

const STUDENT_GROUP = '9c1c0000-0000-4000-8000-000000010001'

// web/src/utils/money.ts, orchestrator decision 2: no decimals on whole amounts ("320 Kč").
const priced = (minor: number, language: Language) =>
  new Intl.NumberFormat(language, {
    style: 'currency',
    currency: 'CZK',
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)

test("a moved booking's .ics carries a higher SEQUENCE, so a strict calendar replaces the event (design §2.2, RFC 5546)", async ({
  request,
}) => {
  needsThrowawayDatabase()
  const customer = await newCustomer(request, { label: 'seq' })
  const reception = await receptionClient(request)
  const { bookingId, slot } = await bookSomewhere(customer)
  await sendMail()
  const icsOf = async (subject: string) => {
    const mail = await onlyMail(request, customer.email, subject)
    return (await mailPart(request, mail.ID, mail.Attachments[0]?.PartID ?? '')).toString('utf8')
  }
  const sequenceOf = (ics: string) => /^SEQUENCE:(\d+)/m.exec(ics)?.[1]
  const download = async () => (await customer.client.send('GET', `/me/bookings/${bookingId}/calendar.ics`)).text()
  const confirmed = await icsOf('Rezervace potvrzena: ')
  expect(sequenceOf(confirmed)).toBe('0')
  expect(sequenceOf(await download())).toBe('0')

  const day = await dayOf(reception, slot.date, SQUASH)
  const panel = await panelOf(reception, bookingId)
  const target = { resourceId: kurt(6), startsAt: slotAt(day, freeHourOn(day, kurt(6))) }
  const preview = await previewMove(reception, bookingId, target.resourceId, target.startsAt)
  await reception.json('POST', `/reception/bookings/${bookingId}/move`, 200, {
    ...target,
    expectedFingerprint: preview.fingerprint,
    expectedVersion: panel.version,
  })
  await sendMail()
  const moved = await icsOf('Rezervace přesunuta: ')
  expect(Number(sequenceOf(moved))).toBeGreaterThan(0)
  const downloaded = await download()
  expect(sequenceOf(downloaded), 'the same number as the calendar download').toBe(sequenceOf(moved))
  expect(parseIcs(moved).events[0]?.uid, 'the same event').toBe(parseIcs(confirmed).events[0]?.uid)
  expect(parseIcs(downloaded).events[0]?.uid).toBe(parseIcs(confirmed).events[0]?.uid)
})
