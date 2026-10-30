import { screen, waitFor, within } from '@testing-library/react'

import { uuidOf } from 'src/test/mocks/catalogue.mock'
import { hoursStore } from 'src/test/mocks/openingHours.mock'
import { enter, openRow, renderOpeningHours, retype, setUpHoursSuite } from 'src/test/renderOpeningHours'

import type { SaveResourceClosureDto } from 'src/api/model'

const CLOSURES = '/api/resource-closures'

const openNew = async (hours = hoursStore()) => {
  const rendered = renderOpeningHours(hours)
  const region = within(await screen.findByRole('region', { name: 'Court closures' }))
  await rendered.user.click(region.getByRole('button', { name: 'Close a court' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Close a court' }))
  const fill = async (court: string, from: string, to: string, reason = 'Výměna podlahy') => {
    await rendered.user.click(dialog.getByRole('button', { name: /^Court: / }))
    await rendered.user.click(screen.getByRole('option', { name: court }))
    await enter(rendered.user, dialog.getByRole('textbox', { name: 'From' }), from)
    await enter(rendered.user, dialog.getByRole('textbox', { name: 'To' }), to)
    await enter(rendered.user, dialog.getByRole('textbox', { name: 'Reason description' }), reason)
  }
  return { ...rendered, dialog, fill }
}

describe('ClosureDialog', () => {
  setUpHoursSuite()

  it('closes a court for the local days and times typed as "D. M. YYYY H:MM", with no banner without bookings', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', '3. 11. 2026 7:00', '5. 11. 2026 22:00')
    await waitFor(() => {
      expect(hours.impact.asked).toHaveLength(1)
    })
    expect(hours.impact.asked[0]?.get('startsOn')).toBe('2026-11-03')
    expect(dialog.queryByText(/at this time/)).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    expect(await screen.findByText('The court is closed.')).toBeInTheDocument()
    const [post] = hours.writes('POST', CLOSURES)
    expect(post?.authorization).toBe('Bearer test-access-token')
    expect(post?.body).toEqual<SaveResourceClosureDto>({
      resourceId: uuidOf(2, 3),
      startsOn: '2026-11-03',
      startsAtMinute: 420,
      endsOn: '2026-11-05',
      endsAtMinute: 1320,
      reasonKind: 'repair',
      reason: 'Výměna podlahy',
    })
    const row = await screen.findByRole('button', { name: /Squash · Kurt 3/ })
    expect(within(row).getByText('03/11 7:00 – 05/11 22:00 · Výměna podlahy')).toBeInTheDocument()
  })

  it('sends a closure over midnight as two local days, and lists whole days ending at 24:00', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', '4/11/2026 22:00', '5/11/2026 2:00', 'Údržba')
    await user.click(dialog.getByRole('button', { name: 'Tournament' }))
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    await screen.findByText('The court is closed.')
    expect(hours.writes('POST', CLOSURES)[0]?.body).toMatchObject({
      startsOn: '2026-11-04',
      startsAtMinute: 1320,
      endsOn: '2026-11-05',
      endsAtMinute: 120,
      reasonKind: 'tournament',
    })

    const region = within(await screen.findByRole('region', { name: 'Court closures' }))
    await user.click(region.getByRole('button', { name: 'Close a court' }))
    const next = within(screen.getByRole('dialog', { name: 'Close a court' }))
    await user.click(next.getByRole('button', { name: /^Court: / }))
    await user.click(screen.getByRole('option', { name: 'Hřiště' }))
    await enter(user, next.getByRole('textbox', { name: 'From' }), '14/11/2026 0:00')
    await enter(user, next.getByRole('textbox', { name: 'To' }), '15/11/2026 24:00')
    await enter(user, next.getByRole('textbox', { name: 'Reason description' }), 'Krajský turnaj')
    await user.click(next.getByRole('button', { name: 'Close court' }))

    expect(hours.writes('POST', CLOSURES)[1]?.body).toMatchObject({ endsOn: '2026-11-15', endsAtMinute: 1440 })
    const row = await screen.findByRole('button', { name: /Hřiště/ })
    expect(within(row).getByText('14–15/11 all day · Krajský turnaj')).toBeInTheDocument()
  })

  it('warns about the affected bookings only when there are some', async () => {
    const hours = hoursStore()
    hours.impact.count = 2
    const { dialog, fill } = await openNew(hours)

    await fill('Squash · Kurt 3', '3/11/2026 7:00', '5/11/2026 22:00')

    const banner = await dialog.findByText(
      'There are 2 bookings at this time. They stay valid and reception will see them to move them.',
    )
    expect(banner.closest('[role="status"]')).toHaveStyle({ backgroundColor: 'var(--mui-palette-warningTint)' })
  })

  it('names a date it cannot read and an end before the start', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', 'zítra', '5/11/2026 22:00')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))
    expect(await dialog.findByText('Enter the date and time as 3/11/2026 7:00.')).toBeInTheDocument()

    await retype(user, dialog.getByRole('textbox', { name: 'From' }), '6/11/2026 7:00')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))
    expect(await dialog.findByText('The end must be after the start.')).toBeInTheDocument()
    expect(hours.writes('POST', CLOSURES)).toHaveLength(0)
  })

  it('shows an overlapping closure at "From"', async () => {
    const hours = hoursStore()
    hours.fail.next = { status: 409, code: 'RESOURCE_CLOSURE_OVERLAP' }
    const { user, dialog, fill } = await openNew(hours)

    await fill('Squash · Kurt 4', '4/11/2026 16:00', '4/11/2026 17:00')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    const copy = 'The court is already closed at this time.'
    expect(await dialog.findByText(copy)).toBeInTheDocument()
    expect(screen.getAllByText(copy)).toHaveLength(2)
    expect(dialog.getByRole('textbox', { name: 'From' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('opens a closure for editing (G9), saves it in full and removes it', async () => {
    const { user, hours } = renderOpeningHours()
    await openRow(user, 'Court closures', /Squash · Kurt 4/)
    const dialog = within(screen.getByRole('dialog', { name: 'Court closure' }))

    expect(dialog.getByRole('textbox', { name: 'From' })).toHaveValue('04/11/2026 15:00')
    expect(dialog.getByRole('textbox', { name: 'To' })).toHaveValue('04/11/2026 18:00')
    expect(dialog.getByRole('button', { name: 'Repair' })).toHaveAttribute('aria-pressed', 'true')
    await retype(user, dialog.getByRole('textbox', { name: 'To' }), '4/11/2026 24:00')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await screen.findByText('The closure is saved.')
    expect(hours.writes('PATCH', CLOSURES)[0]?.body).toMatchObject({ endsOn: '2026-11-04', endsAtMinute: 1440 })
    const row = await screen.findByRole('button', { name: /Squash · Kurt 4/ })
    expect(within(row).getByText('04/11 15:00–24:00 · Oprava podlahy')).toBeInTheDocument()

    await user.click(row)
    const again = within(screen.getByRole('dialog', { name: 'Court closure' }))
    expect(again.getByRole('textbox', { name: 'To' })).toHaveValue('04/11/2026 24:00')
    await user.click(again.getByRole('button', { name: 'Remove closure' }))

    expect(await screen.findByText('The closure is removed.')).toBeInTheDocument()
    expect(hours.writes('DELETE', CLOSURES)).toHaveLength(1)
    expect(await screen.findByText('No court is closed.')).toBeInTheDocument()
  })
  it('asks for the impact only once the window has stayed put for 300 ms', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', '3/11/2026 7:00', '5/11/2026 22:00')
    await waitFor(() => {
      expect(hours.impact.asked).toHaveLength(1)
    })
    await retype(user, dialog.getByRole('textbox', { name: 'To' }), '5/11/2026 22:01')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(hours.impact.asked).toHaveLength(1)

    await waitFor(() => {
      expect(hours.impact.asked).toHaveLength(2)
    })
    expect(hours.impact.asked[1]?.get('endsAtMinute')).toBe('1321')
  })

  it('leaves the edited closure out of its own impact', async () => {
    const { user, hours } = renderOpeningHours()
    await openRow(user, 'Court closures', /Squash · Kurt 4/)

    await waitFor(() => {
      expect(hours.impact.asked).toHaveLength(1)
    })
    expect(hours.impact.asked[0]?.get('excludeClosureId')).toBe(uuidOf(7, 1))
  })

  it('asks for a start at the end of a day as the next day', async () => {
    const { user, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', '3/11/2026 24:00', '5/11/2026 22:00')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    expect(await dialog.findByText('Enter a start at 24:00 as 0:00 of the next day.')).toBeInTheDocument()
  })
})
