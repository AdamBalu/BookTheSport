import { screen, waitFor, within } from '@testing-library/react'

import { uuidOf } from 'src/test/mocks/catalogue.mock'
import { hoursStore } from 'src/test/mocks/openingHours.mock'
import { enter, openRow, renderOpeningHours, retype, setUpHoursSuite } from 'src/test/renderOpeningHours'

import type { SaveOpeningExceptionDto } from 'src/api/model'

const EXCEPTIONS = '/api/opening-hours/exceptions'

const openNew = async (hours = hoursStore()) => {
  const rendered = renderOpeningHours(hours)
  const region = within(await screen.findByRole('region', { name: 'Exceptions' }))
  await rendered.user.click(region.getByRole('button', { name: 'Add exception' }))
  return { ...rendered, dialog: within(screen.getByRole('dialog', { name: 'Add exception' })) }
}

describe('ExceptionDialog', () => {
  setUpHoursSuite()

  it('adds changed hours for one court', async () => {
    const { user, hours, dialog } = await openNew()

    await user.click(dialog.getByRole('button', { name: 'Applies to: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 3' }))
    await user.click(dialog.getByRole('button', { name: 'Changed hours' }))
    expect(dialog.queryByRole('switch', { name: 'Open' })).not.toBeInTheDocument()
    await enter(user, dialog.getByRole('textbox', { name: 'Open from' }), '10:00')
    await enter(user, dialog.getByRole('textbox', { name: 'Open to' }), '18:00')
    await enter(user, dialog.getByRole('textbox', { name: 'Name' }), 'Turnaj mládeže')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('The exception is saved.')).toBeInTheDocument()
    const [post] = hours.writes('POST', EXCEPTIONS)
    expect(post?.authorization).toBe('Bearer test-access-token')
    expect(post?.body).toEqual<SaveOpeningExceptionDto>({
      resourceId: uuidOf(2, 3),
      kind: 'changed_hours',
      dateFrom: '2026-10-30',
      dateTo: '2026-10-30',
      range: { opensMinute: 600, closesMinute: 1080 },
      reason: 'Turnaj mládeže',
    })
    const row = await screen.findByRole('button', { name: /30\/10 · Turnaj mládeže/ })
    expect(within(row).getByText('Squash · Kurt 3 · Changed hours 10:00–18:00')).toBeInTheDocument()
  })

  it('adds a closed day without hours, and needs its name', async () => {
    const { user, hours, dialog } = await openNew()

    expect(dialog.getByRole('button', { name: 'Closed' })).toHaveAttribute('aria-pressed', 'true')
    expect(dialog.queryByRole('textbox', { name: 'Open from' })).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    expect(await dialog.findByText('This field is required.')).toBeInTheDocument()

    await enter(user, dialog.getByRole('textbox', { name: 'Name' }), 'Inventura')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await screen.findByText('The exception is saved.')
    expect(hours.writes('POST', EXCEPTIONS)[0]?.body).toMatchObject({
      kind: 'closed_day',
      resourceId: null,
      range: null,
    })
  })

  it('keeps a public holiday on the whole centre', async () => {
    const { user, dialog } = await openNew()

    await user.click(dialog.getByRole('button', { name: 'Applies to: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 3' }))
    await user.click(dialog.getByRole('button', { name: 'Public holiday' }))

    expect(dialog.getByRole('button', { name: 'Applies to: Whole centre' })).toBeInTheDocument()
    expect(dialog.getByText('A public holiday applies to the whole centre.')).toBeInTheDocument()
    expect(dialog.getByRole('switch', { name: 'Open' })).not.toBeChecked()
  })

  it('shows an overlap with another exception at the dates', async () => {
    const hours = hoursStore()
    hours.fail.next = { status: 409, code: 'OPENING_EXCEPTION_OVERLAP' }
    const { user, dialog } = await openNew(hours)

    await enter(user, dialog.getByRole('textbox', { name: 'Name' }), 'Inventura')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    const copy = 'Another exception already applies to the same scope on these days.'
    expect(await dialog.findByText(copy)).toBeInTheDocument()
    expect(screen.getAllByText(copy)).toHaveLength(2)
    expect(dialog.getByRole('button', { name: 'Date from: 30/10/2026' })).toHaveAttribute('aria-invalid', 'true')
  })

  it('edits a public holiday with hours in full, and deletes it', async () => {
    const { user, hours } = renderOpeningHours()
    await openRow(user, 'Exceptions', /17\/11 · Státní svátek/)
    const dialog = within(screen.getByRole('dialog', { name: 'Edit exception' }))

    expect(dialog.getByRole('button', { name: 'Public holiday' })).toHaveAttribute('aria-pressed', 'true')
    expect(dialog.getByRole('switch', { name: 'Open' })).toBeChecked()
    expect(dialog.getByRole('textbox', { name: 'Open from' })).toHaveValue('8:00')
    await retype(user, dialog.getByRole('textbox', { name: 'Open to' }), '18:00')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    await screen.findByText('The exception is saved.')
    const [patch] = hours.writes('PATCH', EXCEPTIONS)
    expect(patch?.body).toEqual<SaveOpeningExceptionDto>({
      resourceId: null,
      kind: 'public_holiday',
      dateFrom: '2026-11-17',
      dateTo: '2026-11-17',
      range: { opensMinute: 480, closesMinute: 1080 },
      reason: 'Státní svátek',
    })

    await openRow(user, 'Exceptions', /17\/11 · Státní svátek/)
    const again = within(screen.getByRole('dialog', { name: 'Edit exception' }))
    await user.click(again.getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('The exception is deleted.')).toBeInTheDocument()
    expect(hours.writes('DELETE', EXCEPTIONS)).toHaveLength(1)
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /17\/11 · Státní svátek/ })).not.toBeInTheDocument()
    })
  })
  it('refuses a public holiday for one court', async () => {
    const { user, hours, dialog } = await openNew()

    await user.click(dialog.getByRole('button', { name: 'Public holiday' }))
    await user.click(dialog.getByRole('button', { name: 'Applies to: Whole centre' }))
    await user.click(screen.getByRole('option', { name: 'Squash · Kurt 3' }))
    await enter(user, dialog.getByRole('textbox', { name: 'Name' }), 'Svátek')
    await user.click(dialog.getByRole('button', { name: 'Save' }))

    expect(await dialog.findByText('A public holiday applies to the whole centre only.')).toBeInTheDocument()
    expect(hours.writes('POST', EXCEPTIONS)).toHaveLength(0)
  })
})
