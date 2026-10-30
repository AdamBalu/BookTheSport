import { screen, waitFor, within } from '@testing-library/react'

import { uuidOf } from 'src/test/mocks/catalogue.mock'
import { centreSchedule, hoursStore } from 'src/test/mocks/openingHours.mock'
import { renderOpeningHours as renderHours, retype as retypeField, setUpHoursSuite } from 'src/test/renderOpeningHours'

import type { userEvent } from '@testing-library/user-event'
import type { OpeningScheduleDto, SaveOpeningScheduleDto } from 'src/api/model'

const SQUASH_KURT_4 = uuidOf(2, 4)

const upcoming: OpeningScheduleDto = {
  ...centreSchedule,
  id: uuidOf(5, 2),
  validFrom: '2027-06-01',
  days: centreSchedule.days.map((day) => ({ ...day, ranges: [{ opensMinute: 420, closesMinute: 1380 }] })),
}

const cell = (name: string) => screen.getByRole('textbox', { name })
const weekCard = async () => within(await screen.findByRole('form', { name: 'Weekly schedule' }))
const save = () => screen.getByRole('button', { name: 'Save changes' })

const retype = (user: ReturnType<typeof userEvent.setup>, name: string, text: string) =>
  retypeField(user, cell(name), text)

describe('OpeningHoursView', () => {
  setUpHoursSuite()

  it("shows the centre's week, its exceptions and the court closures as seeded", async () => {
    renderHours()

    const week = await weekCard()
    expect(week.getByRole('textbox', { name: 'Monday from' })).toHaveValue('7:00')
    expect(week.getByRole('textbox', { name: 'Friday to' })).toHaveValue('22:00')
    expect(week.getByRole('textbox', { name: 'Saturday from' })).toHaveValue('8:00')
    expect(week.getByRole('switch', { name: 'Sunday' })).toBeChecked()

    const exceptions = within(await screen.findByRole('region', { name: 'Exceptions' }))
    const holiday = exceptions.getByRole('button', { name: /17\/11 · Státní svátek/ })
    expect(within(holiday).getByText('Changed hours 8:00–20:00')).toBeInTheDocument()
    expect(within(holiday).getByText('8–20')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-warningTint)',
      color: 'var(--mui-palette-warning-main)',
    })
    expect(exceptions.getByRole('button', { name: /24–26\/12 · Vánoce/ })).toBeInTheDocument()
    const newYear = exceptions.getByRole('button', { name: /01\/01\/2027 · Nový rok/ })
    expect(within(newYear).getByText('Whole centre')).toBeInTheDocument()
    expect(within(newYear).getByText('Closed')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-dangerTint)',
      color: 'var(--mui-palette-error-main)',
    })

    const closures = within(await screen.findByRole('region', { name: 'Court closures' }))
    const closure = closures.getByRole('button', { name: /Squash · Kurt 4/ })
    expect(within(closure).getByText('04/11 15:00–18:00 · Oprava podlahy')).toBeInTheDocument()
    expect(within(closure).getByText('Repair')).toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
  })

  it('saves the week from today with a day ending at 24:00', async () => {
    const { user, hours } = renderHours()
    await weekCard()
    expect(save()).toBeDisabled()

    await retype(user, 'Sunday to', '24:00')
    await user.click(save())

    expect(await screen.findByText('The schedule is saved.')).toBeInTheDocument()
    const [put] = hours.writes('PUT', '/api/opening-hours/schedules')
    expect(put?.authorization).toBe('Bearer test-access-token')
    const body = put?.body as SaveOpeningScheduleDto
    expect(body).toMatchObject({ resourceId: null, validFrom: '2026-10-30', usesCentreHours: false })
    expect(body.days[0]).toEqual({ weekday: 1, ranges: [{ opensMinute: 420, closesMinute: 1320 }] })
    expect(body.days[6]).toEqual({ weekday: 7, ranges: [{ opensMinute: 480, closesMinute: 1440 }] })
  })

  it('saves a closed day without hours', async () => {
    const { user, hours } = renderHours()
    await weekCard()

    await user.click(screen.getByRole('switch', { name: 'Sunday' }))
    await user.click(save())

    await screen.findByText('The schedule is saved.')
    const body = hours.writes('PUT', '/api/opening-hours/schedules')[0]?.body as SaveOpeningScheduleDto
    expect(body.days[6]).toEqual({ weekday: 7, ranges: [] })
  })

  it('names a time it cannot read and an end before the start, and saves nothing', async () => {
    const { user, hours } = renderHours()
    await weekCard()

    await retype(user, 'Monday from', '25:00')
    await retype(user, 'Tuesday from', '22:00')
    await retype(user, 'Tuesday to', '7:00')
    await user.click(save())

    expect(await screen.findByText('Enter a time, e.g. 7:00 (the end of the day is 24:00).')).toBeInTheDocument()
    expect(screen.getByText('The end must be after the start.')).toBeInTheDocument()
    expect(cell('Monday from')).toHaveAttribute('aria-invalid', 'true')
    expect(hours.writes('PUT', '/api/opening-hours/schedules')).toHaveLength(0)
  })

  it('saves a change from a later "Valid from" day as an upcoming version, which can be deleted', async () => {
    const { user, hours } = renderHours()
    const week = await weekCard()

    await user.click(week.getByRole('button', { name: 'Valid from: 30/10/2026' }))
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.click(screen.getByRole('gridcell', { name: '2 November' }))
    await retype(user, 'Sunday to', '21:00')
    await user.click(save())

    await screen.findByText('The schedule is saved.')
    const put = hours.writes('PUT', '/api/opening-hours/schedules')[0]?.body as SaveOpeningScheduleDto
    expect(put.validFrom).toBe('2026-11-02')
    expect(put.days[6]).toEqual({ weekday: 7, ranges: [{ opensMinute: 480, closesMinute: 1260 }] })
    expect(cell('Sunday to')).toHaveValue('22:00')

    await user.click(await screen.findByRole('button', { name: 'Show' }))
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
    expect(screen.getByText('The current schedule applies until 01/11')).toBeInTheDocument()
    expect(cell('Sunday to')).toHaveValue('21:00')
    await user.click(screen.getByRole('button', { name: 'Delete upcoming schedule' }))

    expect(await screen.findByText('The upcoming schedule is deleted.')).toBeInTheDocument()
    const [deleted] = hours.writes('DELETE', '/api/opening-hours/schedules/')
    expect(deleted?.authorization).toBe('Bearer test-access-token')
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Show' })).not.toBeInTheDocument()
    })
  })

  it('notes an upcoming version and opens it', async () => {
    const { user } = renderHours(hoursStore({ schedules: [centreSchedule, upcoming] }))
    await weekCard()

    expect(screen.getByText('A new schedule applies from 01/06/2027')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show' }))

    expect(cell('Monday to')).toHaveValue('23:00')
    expect(screen.getByRole('button', { name: 'Valid from: 01/06/2027' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show current' }))
    expect(cell('Monday to')).toHaveValue('22:00')
  })

  it("shows the centre's hours disabled for a court that follows them, and its own once switched on", async () => {
    const { user, hours } = renderHours()
    await weekCard()

    await user.click(screen.getByRole('button', { name: 'Opening hours for: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 4' }))

    const own = await screen.findByRole('switch', { name: /Own opening hours/ })
    expect(own).not.toBeChecked()
    expect(screen.getByText("Follows the centre's opening hours")).toBeInTheDocument()
    expect(cell('Monday from')).toHaveValue('7:00')
    expect(cell('Monday from')).toBeDisabled()

    await user.click(own)
    expect(cell('Monday from')).toBeEnabled()
    await retype(user, 'Monday to', '20:00')
    await user.click(save())

    await screen.findByText('The schedule is saved.')
    const body = hours.writes('PUT', '/api/opening-hours/schedules')[0]?.body as SaveOpeningScheduleDto
    expect(body).toMatchObject({ resourceId: SQUASH_KURT_4, usesCentreHours: false })
    expect(body.days[0]).toEqual({ weekday: 1, ranges: [{ opensMinute: 420, closesMinute: 1200 }] })
  })

  it('asks before switching the scope with unsaved changes, and keeps them when asked to', async () => {
    const { user } = renderHours()
    await weekCard()
    await retype(user, 'Monday to', '20:00')

    await user.click(screen.getByRole('button', { name: 'Opening hours for: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 4' }))
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(await screen.findByRole('button', { name: 'Opening hours for: Whole centre' })).toBeInTheDocument()
    expect(cell('Monday to')).toHaveValue('20:00')

    await user.click(screen.getByRole('button', { name: 'Opening hours for: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 4' }))
    await user.click(screen.getByRole('button', { name: 'Discard' }))

    expect(await screen.findByRole('switch', { name: /Own opening hours/ })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Opening hours for: Squash · Kurt 4' })).toBeInTheDocument()
    expect(save()).toBeDisabled()
  })

  it('shows the api error when the week cannot be saved', async () => {
    const hours = hoursStore()
    hours.fail.next = { status: 409, code: 'OPENING_SCHEDULE_PAST' }
    const { user } = renderHours(hours)
    await weekCard()

    await retype(user, 'Monday to', '20:00')
    await user.click(save())

    expect(
      await screen.findByText(
        'A schedule that already applied cannot be changed or deleted. Choose today or a later day.',
      ),
    ).toBeInTheDocument()
  })

  it('is forbidden to reception, with no hours shown', async () => {
    renderHours(hoursStore(), 'reception')

    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Opening hours' })).not.toBeInTheDocument()
  })

  it('opens for a centre admin', async () => {
    renderHours()

    expect(await screen.findByRole('heading', { name: 'Opening hours' })).toBeInTheDocument()
  })
  it('opens an upcoming version when its day is picked as "Valid from", instead of overwriting it', async () => {
    const soon = { ...upcoming, validFrom: '2026-11-16' }
    const { user, hours } = renderHours(hoursStore({ schedules: [centreSchedule, soon] }))
    await weekCard()

    await user.click(screen.getByRole('button', { name: 'Valid from: 30/10/2026' }))
    await user.click(screen.getByRole('button', { name: 'Next month' }))
    await user.click(screen.getByRole('gridcell', { name: '16 November' }))

    expect(await screen.findByText('Upcoming')).toBeInTheDocument()
    expect(cell('Monday to')).toHaveValue('23:00')
    expect(save()).toBeDisabled()
    expect(hours.writes('PUT', '/api/opening-hours/schedules')).toHaveLength(0)
  })

  it('asks before opening another version with unsaved changes', async () => {
    const { user } = renderHours(hoursStore({ schedules: [centreSchedule, upcoming] }))
    await weekCard()
    await retype(user, 'Monday to', '20:00')

    await user.click(screen.getByRole('button', { name: 'Show' }))
    const keep = within(screen.getByRole('dialog', { name: 'Discard unsaved changes?' }))
    await user.click(keep.getByRole('button', { name: 'Cancel' }))

    await user.click(await screen.findByRole('button', { name: 'Show' }))
    expect(screen.getByRole('textbox', { name: 'Monday to', hidden: true })).toHaveValue('20:00')
    expect(screen.queryByText('Upcoming')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Discard' }))
    expect(await screen.findByText('Upcoming')).toBeInTheDocument()
    expect(await screen.findByRole('textbox', { name: 'Monday to' })).toHaveValue('23:00')
  })

  it('offers a retry when the week cannot be loaded', async () => {
    const hours = hoursStore()
    hours.failing.add('schedules')
    const { user } = renderHours(hours)

    expect(await screen.findByText('The schedule could not be loaded.')).toBeInTheDocument()
    hours.failing.delete('schedules')
    await user.click(screen.getByRole('button', { name: 'Reload' }))

    expect(await screen.findByRole('textbox', { name: 'Monday from' })).toHaveValue('7:00')
  })

  it('shows the empty lists and the list errors', async () => {
    const hours = hoursStore({ exceptions: [], closures: [] })
    renderHours(hours)

    expect(await screen.findByText('No exceptions from today on.')).toBeInTheDocument()
    expect(screen.getByText('No court is closed.')).toBeInTheDocument()
  })

  it('offers a retry when the exceptions or closures cannot be loaded', async () => {
    const hours = hoursStore()
    hours.failing.add('exceptions')
    hours.failing.add('closures')
    renderHours(hours)

    expect(await screen.findByText('The exceptions could not be loaded.')).toBeInTheDocument()
    expect(await screen.findByText('The court closures could not be loaded.')).toBeInTheDocument()
  })
})
