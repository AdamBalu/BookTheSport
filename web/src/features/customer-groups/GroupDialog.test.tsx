import { screen, waitFor, within } from '@testing-library/react'

import { pickDayMonth } from 'src/test/dayMonth'
import { clenove, groupsStore, membershipGroup, seniori, studenti, vsichni } from 'src/test/mocks/customerGroups.mock'
import { renderGroups, setUpGroupsSuite } from 'src/test/renderCustomerGroups'

import type { userEvent } from '@testing-library/user-event'

type User = ReturnType<typeof userEvent.setup>

const GROUPS = '/api/pricing/customer-groups'
const dialog = () => within(screen.getByRole('dialog'))

const pickKind = async (user: User, option: string) => {
  await user.click(dialog().getByRole('button', { name: /^Group membership validity/ }))
  await user.click(await screen.findByRole('option', { name: option }))
}

const openNew = async (user: User) => {
  await user.click(await screen.findByRole('button', { name: 'New group' }))
  await user.type(dialog().getByLabelText('Name'), 'Junioři')
}

const DAYS = { '30. 6.': ['June', '30 June'], '31. 8.': ['August', '31 August'] } as const
const pickYearly = (user: User, day: keyof typeof DAYS) => {
  const [month, label] = DAYS[day]
  return pickDayMonth(user, 'Day and month', month, label)
}

const recompute = () => dialog().getByRole('radio', { name: /Recalculate for existing members too/ })

// The api's answers wait until `release`.
const held = () => {
  const release = vi.fn()
  const hold = new Promise<void>((resolve) => {
    release.mockImplementation(resolve)
  })
  return { hold, release }
}

const openEdit = async (user: User, name: string) => {
  await user.click(await screen.findByRole('button', { name: `Edit group ${name}` }))
  expect(dialog().getByRole('heading', { name: `Edit group · ${name}` })).toBeInTheDocument()
}

describe('GroupDialog', () => {
  setUpGroupsSuite()

  it.each([
    { option: 'Permanent', input: null, validity: { kind: 'permanent' } },
    { option: 'Until a date', input: null, validity: { kind: 'until_date', untilDate: '2026-10-30' } },
    { option: 'Every year until', input: null, validity: { kind: 'yearly', untilMmdd: 630 } },
    { option: 'Months from joining', input: ['Number of months', '12'], validity: { kind: 'months', months: 12 } },
  ] as const)('creates a manual group valid "$option"', async ({ option, input, validity }) => {
    const { user, store } = renderGroups()
    await openNew(user)
    expect(dialog().getByRole('radio', { name: /Manually/ })).toBeChecked()
    expect(
      dialog().getByRole('radio', { name: /Manually.*Reception adds them and sets the validity/ }),
    ).toBeInTheDocument()
    expect(
      dialog().getByRole('radio', { name: /Verified at reception.*Reception checks a document, e.g. ISIC/ }),
    ).toBeInTheDocument()
    expect(dialog().queryByRole('button', { name: 'Archive group' })).not.toBeInTheDocument()
    await pickKind(user, option)
    if (option === 'Every year until') await pickYearly(user, '30. 6.')
    if (input) await user.type(dialog().getByLabelText(input[0]), input[1])
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    expect(await screen.findByText('The group Junioři is created.')).toBeInTheDocument()
    expect(store.sent('POST', GROUPS)).toEqual([
      {
        name: 'Junioři',
        joinRule: 'manual',
        validity: { untilDate: null, untilMmdd: null, months: null, ...validity },
      },
    ])
  })

  it('creates a membership group with the permanent rule and no validity fields (G-V12)', async () => {
    const store = groupsStore()
    const { user } = renderGroups(store)
    await openNew(user)

    await pickKind(user, 'Until a date')
    await user.click(dialog().getByRole('radio', { name: /^By membership/ }))

    expect(dialog().queryByRole('button', { name: /^Group membership validity/ })).not.toBeInTheDocument()
    expect(dialog().getByText(/The membership bought sets the validity/)).toBeInTheDocument()
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    await waitFor(() => {
      expect(store.calls.filter((call) => call.method === 'POST').map((call) => call.body)).toEqual([
        {
          name: 'Junioři',
          joinRule: 'membership',
          validity: { kind: 'permanent', untilDate: null, untilMmdd: null, months: null },
        },
      ])
    })
  })

  it('edits only the name of a membership group, which reads its way in and validity', async () => {
    const store = groupsStore([vsichni, membershipGroup])
    const { user } = renderGroups(store)

    await openEdit(user, membershipGroup.name)

    expect(dialog().getByText('By membership')).toBeInTheDocument()
    expect(dialog().getByText('By the membership')).toBeInTheDocument()
    expect(dialog().queryByRole('button', { name: /^Group membership validity/ })).not.toBeInTheDocument()
  })

  it('offers the document expiry only to a group verified at reception', async () => {
    const { user, store } = renderGroups()
    await openNew(user)
    await user.click(dialog().getByRole('button', { name: /^Group membership validity/ }))
    expect(screen.queryByRole('option', { name: 'Until the document expires' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(dialog().getByRole('radio', { name: /Verified at reception/ }))
    await pickKind(user, 'Until the document expires')
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    await screen.findByText('The group Junioři is created.')
    expect(store.sent('POST', GROUPS)).toEqual([
      {
        name: 'Junioři',
        joinRule: 'desk_verified',
        validity: { kind: 'document', untilDate: null, untilMmdd: null, months: null },
      },
    ])
  })

  it('keeps letters out of the months, whose unit sits in the field', async () => {
    const { user } = renderGroups()
    await user.click(await screen.findByRole('button', { name: 'New group' }))
    await pickKind(user, 'Months from joining')
    const months = dialog().getByLabelText('Number of months')
    await user.type(months, '12 m')
    expect(months).toHaveValue('12')
    await user.clear(months)
    await user.click(months)
    await user.paste('6 months')
    expect(months).toHaveValue('6')
    await user.paste('2 days')
    expect(months).toHaveValue('6')
  })

  it('shows the validation copy and sends nothing for an invalid form', async () => {
    const { user, store } = renderGroups()
    await user.click(await screen.findByRole('button', { name: 'New group' }))
    await pickKind(user, 'Months from joining')
    await user.type(dialog().getByLabelText('Number of months'), '61')
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    expect(await dialog().findByText('This field is required.')).toBeInTheDocument()
    expect(dialog().getByText('Enter a whole number of months from 1 to 60.')).toBeInTheDocument()
    expect(store.sent('POST', GROUPS)).toEqual([])
  })

  it('puts a taken name on the field and in a toast', async () => {
    const store = groupsStore()
    store.state.failNext = { status: 409, code: 'GROUP_NAME_TAKEN' }
    const { user } = renderGroups(store)
    await openNew(user)
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    expect(await screen.findAllByText('There already is a group with this name.')).toHaveLength(2)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('previews a changed rule and saves it for new members only, by default', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, studenti.name)
    expect(dialog().queryByText(/Affects/)).not.toBeInTheDocument()

    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')

    expect(dialog().getByText('Previously: until the document expires')).toBeInTheDocument()
    const title = await dialog().findByText('Affects 612 customers in the group')
    expect(title.closest('div')?.querySelector('svg')).toHaveStyle({ color: 'var(--mui-palette-warning-main)' })
    expect(title.closest('div')?.parentElement).toHaveStyle({
      backgroundColor: 'var(--mui-palette-background-default)',
    })
    expect(dialog().getByRole('radio', { name: /New members only/ })).toBeChecked()
    expect(
      await dialog().findByText('All 612 get a validity until 30/06/2027; 41 of them lose the group earlier'),
    ).toBeInTheDocument()
    expect(store.calls.filter((call) => call.path.endsWith('/impact')).at(-1)?.search).toBe(
      '?kind=yearly&untilMmdd=630',
    )

    await user.click(dialog().getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('The group Studenti is saved.')).toBeInTheDocument()
    expect(store.sent('PATCH', `${GROUPS}/${studenti.id}`)).toEqual([
      { validity: { kind: 'yearly', untilDate: null, untilMmdd: 630, months: null } },
    ])
  })

  it('recomputes for existing members when chosen, and shows an overlap as the api copy', async () => {
    const store = groupsStore()
    store.state.failNext = { status: 409, code: 'GROUP_MEMBERSHIP_OVERLAP' }
    const { user } = renderGroups(store)
    await openEdit(user, clenove.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')
    await user.click(await dialog().findByRole('radio', { name: /Recalculate for existing members too/ }))
    await user.click(dialog().getByRole('button', { name: 'Save changes' }))

    expect(
      await screen.findByText(
        "The recalculation would overlap a customer's other membership of the group. Save the change for new members only.",
      ),
    ).toBeInTheDocument()
    expect(store.sent('PATCH', `${GROUPS}/${clenove.id}`)).toEqual([
      { validity: { kind: 'yearly', untilDate: null, untilMmdd: 630, months: null }, applyToExisting: true },
    ])
  })

  it('cannot recompute a document expiry and says why', async () => {
    const store = groupsStore()
    store.state.impact = { ...store.state.impact, memberCount: 94, recomputable: false, uniformValidUntil: null }
    const { user } = renderGroups(store)
    await openEdit(user, seniori.name)
    await pickKind(user, 'Until the document expires')

    expect(await dialog().findByText('Affects 94 customers in the group')).toBeInTheDocument()
    expect(dialog().getByRole('radio', { name: /Recalculate for existing members too/ })).toBeDisabled()
    expect(dialog().getByText("The validity would follow existing members' documents")).toBeInTheDocument()
    expect(
      dialog().getByText(
        "Reception enters a document's expiry when verifying it, so it cannot be recalculated for existing members.",
      ),
    ).toBeInTheDocument()
  })

  it('archives the group from the dialog', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, clenove.name)
    await user.click(dialog().getByRole('button', { name: 'Archive group' }))

    expect(await screen.findByText('The group Členové is archived.')).toBeInTheDocument()
    expect(store.sent('POST', `${GROUPS}/${clenove.id}/archive`)).toHaveLength(1)
    expect(await screen.findByRole('button', { name: 'Archived (1)' })).toBeInTheDocument()
  })
  it('shows no impact of another rule while the right one loads', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, studenti.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')
    expect(
      await dialog().findByText('All 612 get a validity until 30/06/2027; 41 of them lose the group earlier'),
    ).toBeInTheDocument()

    const { hold, release } = held()
    store.state.hold = hold
    store.state.impact = {
      ...store.state.impact,
      memberCount: 140,
      endEarlierCount: 0,
      uniformValidUntil: '2027-08-31',
    }
    await pickYearly(user, '31. 8.')

    expect(await dialog().findByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(dialog().queryByText(/All 612/)).not.toBeInTheDocument()
    expect(recompute()).toBeDisabled()
    release()
    expect(await dialog().findByText('All 140 get a validity until 31/08/2027')).toBeInTheDocument()
    expect(dialog().getByText('Affects 140 customers in the group')).toBeInTheDocument()
    expect(recompute()).toBeEnabled()
  })

  it('shows no impact of another group while the right one loads', async () => {
    const { user, store } = renderGroups()
    store.state.impact = {
      ...store.state.impact,
      memberCount: 140,
      endEarlierCount: 0,
      uniformValidUntil: '2027-08-31',
    }
    await screen.findByRole('button', { name: `Edit group ${clenove.name}` })
    const next = held()
    store.state.hold = next.hold
    await openEdit(user, clenove.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '31. 8.')
    expect(await dialog().findByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(dialog().queryByText(/All 140/)).not.toBeInTheDocument()
    expect(dialog().getByText('Affects 148 customers in the group')).toBeInTheDocument()
    next.release()
    expect(await dialog().findByText('All 140 get a validity until 31/08/2027')).toBeInTheDocument()
  })

  it('says when the impact cannot be loaded and offers no recompute', async () => {
    const store = groupsStore()
    store.state.impactFailure = { status: 409, code: 'CUSTOMER_GROUP_ARCHIVED' }
    const { user } = renderGroups(store)
    await openEdit(user, clenove.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')

    expect(await dialog().findByText('The group is archived. Restore it first.')).toBeInTheDocument()
    expect(dialog().queryByRole('status', { name: 'Loading' })).not.toBeInTheDocument()
    expect(recompute()).toBeDisabled()
  })

  it('goes back to new members only when the rule changes after choosing the recompute', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, clenove.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')
    await user.click(await dialog().findByRole('radio', { name: /Recalculate for existing members too/ }))
    expect(recompute()).toBeChecked()

    await pickYearly(user, '31. 8.')
    expect(await dialog().findByText(/^All 612 get a validity/)).toBeInTheDocument()
    expect(dialog().getByRole('radio', { name: /New members only/ })).toBeChecked()
    await user.click(dialog().getByRole('button', { name: 'Save changes' }))

    await screen.findByText('The group Členové is saved.')
    expect(store.sent('PATCH', `${GROUPS}/${clenove.id}`)).toEqual([
      { validity: { kind: 'yearly', untilDate: null, untilMmdd: 831, months: null } },
    ])
  })

  it('cannot recompute a rule that would overlap a membership and says why', async () => {
    const store = groupsStore()
    store.state.impact = { ...store.state.impact, conflictCount: 3 }
    const { user } = renderGroups(store)
    await openEdit(user, clenove.name)
    await pickKind(user, 'Every year until')
    await pickYearly(user, '30. 6.')

    expect(
      await dialog().findByText("The recalculation would overlap a customer's other membership of the group"),
    ).toBeInTheDocument()
    expect(recompute()).toBeDisabled()
  })

  it.each([
    { option: 'Every year until', dayMonth: '30. 6.' as const },
    { option: 'Until a date', dayMonth: null },
  ])('says that recomputing $option changes no one when no member is affected', async ({ option, dayMonth }) => {
    const store = groupsStore([vsichni, clenove])
    store.state.impact = { ...store.state.impact, memberCount: 0, endEarlierCount: 0, uniformValidUntil: null }
    const { user } = renderGroups(store)
    await openEdit(user, clenove.name)
    await pickKind(user, option)
    if (dayMonth) await pickYearly(user, dayMonth)
    else {
      await user.click(dialog().getByRole('button', { name: 'Date: Choose a date' }))
      await user.click(screen.getByRole('gridcell', { name: '31 October' }))
    }

    expect(await dialog().findByText("No existing member's validity changes")).toBeInTheDocument()
    expect(dialog().getByText('Affects 0 customers in the group')).toBeInTheDocument()
    expect(dialog().queryByText(/from the day they were added/)).not.toBeInTheDocument()
  })

  it('picks the day and month from a calendar without a year, 29 February included', async () => {
    const { user, store } = renderGroups()
    await openNew(user)
    await pickKind(user, 'Every year until')
    expect(dialog().getByRole('button', { name: 'Day and month: Choose a day and month' })).toBeInTheDocument()

    await pickDayMonth(user, 'Day and month', 'February', '29 February')
    expect(dialog().getByRole('button', { name: 'Day and month: 29/02' })).toBeInTheDocument()
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    expect(await screen.findByText('The group Junioři is created.')).toBeInTheDocument()
    expect(store.sent('POST', GROUPS)).toEqual([
      expect.objectContaining({ validity: { kind: 'yearly', untilDate: null, untilMmdd: 229, months: null } }),
    ])
  })

  it('asks for the day and month before creating a yearly group', async () => {
    const { user, store } = renderGroups()
    await openNew(user)
    await pickKind(user, 'Every year until')
    await user.click(dialog().getByRole('button', { name: 'Create group' }))

    expect(await dialog().findByText('Choose a day and month.')).toBeInTheDocument()
    expect(store.sent('POST', GROUPS)).toEqual([])
  })

  it('holds the dialog while a save or an archive runs, and runs only one of them', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, clenove.name)
    await user.type(dialog().getByLabelText('Name'), ' A')
    const saving = held()
    store.state.hold = saving.hold
    await user.click(dialog().getByRole('button', { name: 'Save changes' }))
    expect(dialog().getByRole('button', { name: 'Archive group' })).toBeDisabled()
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(dialog().getByRole('button', { name: 'Close' })).toBeDisabled()
    saving.release()
    await screen.findByText('The group Členové A is saved.')

    store.state.hold = undefined
    await openEdit(user, 'Členové A')
    const archiving = held()
    store.state.hold = archiving.hold
    await user.click(dialog().getByRole('button', { name: 'Archive group' }))
    expect(dialog().getByRole('button', { name: 'Save changes' })).toBeDisabled()
    expect(dialog().getByRole('button', { name: 'Cancel' })).toBeDisabled()
    archiving.release()
    expect(await screen.findByText('The group Členové A is archived.')).toBeInTheDocument()
  })

  it('leaves a new end date empty and asks no impact until one is picked', async () => {
    const { user, store } = renderGroups()
    await openEdit(user, clenove.name)
    await pickKind(user, 'Until a date')

    expect(dialog().getByRole('button', { name: 'Date: Choose a date' })).toBeInTheDocument()
    expect(dialog().queryByText(/Affects/)).not.toBeInTheDocument()
    await user.click(dialog().getByRole('button', { name: 'Save changes' }))
    expect(await dialog().findByText('This field is required.')).toBeInTheDocument()
    expect(store.calls.filter((call) => call.path.endsWith('/impact'))).toEqual([])
    expect(store.sent('PATCH', `${GROUPS}/${clenove.id}`)).toEqual([])

    await user.click(dialog().getByRole('button', { name: 'Date: Choose a date' }))
    await user.click(screen.getByRole('gridcell', { name: '31 October' }))
    expect(await dialog().findByText('Affects 612 customers in the group')).toBeInTheDocument()
    expect(store.calls.filter((call) => call.path.endsWith('/impact')).at(-1)?.search).toBe(
      '?kind=until_date&untilDate=2026-10-31',
    )
  })
})
