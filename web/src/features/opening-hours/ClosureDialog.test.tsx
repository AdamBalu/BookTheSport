import { screen, waitFor, within } from '@testing-library/react'

import { uuidOf } from 'src/test/mocks/catalogue.mock'
import { hoursStore } from 'src/test/mocks/openingHours.mock'
import { enter, openRow, renderOpeningHours, setUpHoursSuite } from 'src/test/renderOpeningHours'
import { mockViewport } from 'src/test/viewport'

import type { SaveResourceClosureDto } from 'src/api/model'

const CLOSURES = '/api/resource-closures'

type User = ReturnType<typeof renderOpeningHours>['user']
type Scope = Pick<typeof screen, 'getByRole'>

// Opens the range picker from Od or Do and clicks the days ("3 November"), paging forward to reach them.
const pickDays = async (user: User, dialog: Scope, edge: 'From' | 'To', days: string[], apply = true) => {
  await user.click(dialog.getByRole('button', { name: new RegExp(`^${edge} – date: `) }))
  const picker = within(screen.getByRole('dialog', { name: 'Choose a date' }))
  for (const day of days) {
    while (!picker.queryByRole('gridcell', { name: day })) {
      await user.click(picker.getByRole('button', { name: 'Next month' }))
    }
    await user.click(picker.getByRole('gridcell', { name: day }))
  }
  if (apply) await user.click(picker.getByRole('button', { name: 'Apply' }))
  return picker
}

const openNew = async (hours = hoursStore()) => {
  const rendered = renderOpeningHours(hours)
  const region = within(await screen.findByRole('region', { name: 'Court closures' }))
  await rendered.user.click(region.getByRole('button', { name: 'Close a court' }))
  const dialog = within(screen.getByRole('dialog', { name: 'Close a court' }))
  const fill = async (
    court: string,
    [fromDay, fromTime]: [string, string],
    [toDay, toTime]: [string, string],
    reason = 'Výměna podlahy',
  ) => {
    await rendered.user.click(dialog.getByRole('button', { name: /^Court: / }))
    await rendered.user.click(screen.getByRole('option', { name: court }))
    await pickDays(rendered.user, dialog, 'From', [fromDay, toDay])
    enter(dialog.getByRole('textbox', { name: 'From – time' }), fromTime)
    enter(dialog.getByRole('textbox', { name: 'To – time' }), toTime)
    enter(dialog.getByRole('textbox', { name: 'Reason description' }), reason)
  }
  return { ...rendered, dialog, fill }
}

describe('ClosureDialog', () => {
  setUpHoursSuite()

  // The whole flow on the full page: all CPU (React and role queries), up to 4.2 s under load, so it gets a longer limit.
  it(
    'closes a court for the days picked in the range picker and the times typed, with no banner without bookings',
    { timeout: 15_000 },
    async () => {
      const { user, hours, dialog, fill } = await openNew()

      expect(dialog.getByRole('button', { name: 'From – date: 30/10/2026' })).toBeInTheDocument()
      expect(dialog.getByText('For the end of the day, enter 24:00.')).toBeInTheDocument()
      await fill('Squash · Kurt 3', ['3 November', '7:00'], ['5 November', '22:00'])
      expect(dialog.getByRole('button', { name: 'From – date: 03/11/2026' })).toBeInTheDocument()
      expect(dialog.getByRole('button', { name: 'To – date: 05/11/2026' })).toBeInTheDocument()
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
    },
  )

  it('shows the range in the picker, fades the days before the centre’s today and counts the days', async () => {
    const { user, dialog } = await openNew()

    const picker = await pickDays(user, dialog, 'From', ['3 November'], false)
    expect(picker.getByRole('button', { name: 'Apply' })).toBeDisabled()
    await user.click(picker.getByRole('button', { name: 'Previous month' }))
    expect(picker.getByRole('gridcell', { name: '29 October' })).toBeDisabled()
    expect(picker.getByRole('gridcell', { name: '30 October' })).toHaveAttribute('aria-current', 'date')
    await user.click(picker.getByRole('button', { name: 'Next month' }))
    await user.click(picker.getByRole('gridcell', { name: '5 November' }))

    expect(picker.getByText('3 days')).toBeInTheDocument()
    expect(picker.getByRole('gridcell', { name: '4 November' })).toHaveAttribute('data-range', 'middle')
    expect(picker.getByRole('button', { name: 'Apply' })).toBeEnabled()
  })

  it('moves only the end when the picker is opened from Do', async () => {
    const { user, dialog } = await openNew()

    await pickDays(user, dialog, 'From', ['3 November', '5 November'])
    await pickDays(user, dialog, 'To', ['8 November'])

    expect(dialog.getByRole('button', { name: 'From – date: 03/11/2026' })).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'To – date: 08/11/2026' })).toBeInTheDocument()
  })

  it('sends a closure over midnight as two local days', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', ['4 November', '22:00'], ['5 November', '2:00'], 'Údržba')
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
  })

  it('sends a whole-day closure ending at 24:00 and lists it as whole days', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Kurt 5', ['14 November', '0:00'], ['15 November', '24:00'], 'Krajský turnaj')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    await screen.findByText('The court is closed.')
    expect(hours.writes('POST', CLOSURES)[0]?.body).toMatchObject({
      startsOn: '2026-11-14',
      startsAtMinute: 0,
      endsOn: '2026-11-15',
      endsAtMinute: 1440,
    })
    const row = await screen.findByRole('button', { name: /^Kurt 5/ })
    expect(within(row).getByText('14–15/11 all day · Krajský turnaj')).toBeInTheDocument()
  })

  it('warns about the affected bookings only when there are some', async () => {
    const hours = hoursStore()
    hours.impact.count = 2
    const { dialog, fill } = await openNew(hours)

    await fill('Squash · Kurt 3', ['3 November', '7:00'], ['5 November', '22:00'])

    const banner = await dialog.findByText(
      'There are 2 bookings at this time. They stay valid and reception will see them to move them. Customers with an e-mail will be told.',
    )
    expect(banner.closest('[role="status"]')).toHaveStyle({ backgroundColor: 'var(--mui-palette-warningTint)' })
  })

  it('names a time it cannot read and an end before the start', async () => {
    const { user, hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', ['6 November', 'ráno'], ['6 November', '22:00'])
    await user.click(dialog.getByRole('button', { name: 'Close court' }))
    expect(await dialog.findByText('Enter a time, e.g. 7:00 (the end of the day is 24:00).')).toBeInTheDocument()
    expect(dialog.getByRole('textbox', { name: 'From – time' })).toHaveAttribute('aria-invalid', 'true')

    enter(dialog.getByRole('textbox', { name: 'From – time' }), '23:00')
    await user.click(dialog.getByRole('button', { name: 'Close court' }))
    expect(await dialog.findByText('The end must be after the start.')).toBeInTheDocument()
    expect(hours.writes('POST', CLOSURES)).toHaveLength(0)
  })

  it('asks for a start at the end of a day as the next day', async () => {
    const { user, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', ['3 November', '24:00'], ['5 November', '22:00'])
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    expect(await dialog.findByText('Enter a start at 24:00 as 0:00 of the next day.')).toBeInTheDocument()
  })

  it('shows an overlapping closure at "From"', async () => {
    const hours = hoursStore()
    hours.fail.next = { status: 409, code: 'RESOURCE_CLOSURE_OVERLAP' }
    const { user, dialog, fill } = await openNew(hours)

    await fill('Squash · Kurt 4', ['4 November', '16:00'], ['4 November', '17:00'])
    await user.click(dialog.getByRole('button', { name: 'Close court' }))

    const copy = 'The court is already closed at this time.'
    expect(await dialog.findByText(copy)).toBeInTheDocument()
    expect(screen.getAllByText(copy)).toHaveLength(2)
    expect(dialog.getByRole('textbox', { name: 'From – time' })).toHaveAttribute('aria-invalid', 'true')
    expect(dialog.getByRole('button', { name: /^From – date: / })).toHaveAttribute('aria-invalid', 'true')
  })

  it('opens a closure for editing (G9) with its days and times, saves it in full and removes it', async () => {
    const { user, hours } = renderOpeningHours()
    await openRow(user, 'Court closures', /Squash · Kurt 4/)
    const dialog = within(screen.getByRole('dialog', { name: 'Court closure' }))

    expect(dialog.getByRole('button', { name: 'From – date: 04/11/2026' })).toBeInTheDocument()
    expect(dialog.getByRole('textbox', { name: 'From – time' })).toHaveValue('15:00')
    expect(dialog.getByRole('button', { name: 'To – date: 04/11/2026' })).toBeInTheDocument()
    expect(dialog.getByRole('textbox', { name: 'To – time' })).toHaveValue('18:00')
    expect(dialog.getByRole('button', { name: 'Repair' })).toHaveAttribute('aria-pressed', 'true')
    enter(dialog.getByRole('textbox', { name: 'To – time' }), '24:00')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await screen.findByText('The closure is saved.')
    expect(hours.writes('PATCH', CLOSURES)[0]?.body).toMatchObject({
      startsOn: '2026-11-04',
      startsAtMinute: 900,
      endsOn: '2026-11-04',
      endsAtMinute: 1440,
    })
    const row = await screen.findByRole('button', { name: /Squash · Kurt 4/ })
    expect(within(row).getByText('04/11 15:00–24:00 · Oprava podlahy')).toBeInTheDocument()

    await user.click(row)
    const again = within(screen.getByRole('dialog', { name: 'Court closure' }))
    expect(again.getByRole('button', { name: 'To – date: 04/11/2026' })).toBeInTheDocument()
    expect(again.getByRole('textbox', { name: 'To – time' })).toHaveValue('24:00')
    await user.click(again.getByRole('button', { name: 'Remove closure' }))

    expect(await screen.findByText('The closure is removed.')).toBeInTheDocument()
    expect(hours.writes('DELETE', CLOSURES)).toHaveLength(1)
    expect(await screen.findByText('No court is closed.')).toBeInTheDocument()
  })

  it('asks for the impact only once the window has stayed put for 300 ms', async () => {
    const { hours, dialog, fill } = await openNew()

    await fill('Squash · Kurt 3', ['3 November', '7:00'], ['5 November', '22:00'])
    await waitFor(() => {
      expect(hours.impact.asked).toHaveLength(1)
    })
    enter(dialog.getByRole('textbox', { name: 'To – time' }), '22:01')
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

  it('closes the picker on Escape without taking its days, then the dialog, which opens fresh again', async () => {
    const { user, dialog } = await openNew()

    await pickDays(user, dialog, 'From', ['3 November', '5 November'], false)
    await user.keyboard('{Escape}')

    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'From – date: 30/10/2026' })).toBeInTheDocument()
    enter(dialog.getByRole('textbox', { name: 'From – time' }), '7:00')
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Close a court' })).not.toBeInTheDocument()
    })

    const region = within(screen.getByRole('region', { name: 'Court closures' }))
    await user.click(region.getByRole('button', { name: 'Close a court' }))
    const next = within(screen.getByRole('dialog', { name: 'Close a court' }))
    expect(next.getByRole('textbox', { name: 'From – time' })).toHaveValue('')
  })

  it('picks the days in a sheet on a phone, applied with the full-width button', async () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    const { user, dialog } = await openNew()

    await pickDays(user, dialog, 'From', ['3 November', '5 November'])

    expect(screen.queryByRole('dialog', { name: 'Choose a date' })).not.toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'From – date: 03/11/2026' })).toBeInTheDocument()
    expect(dialog.getByRole('button', { name: 'To – date: 05/11/2026' })).toBeInTheDocument()
  })
})
