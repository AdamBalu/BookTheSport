import { screen, within } from '@testing-library/react'

import { clenove, groupsStore, seniori, studenti } from 'src/test/mocks/customerGroups.mock'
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

const openEdit = async (user: User, name: string) => {
  await user.click(await screen.findByRole('button', { name: `Edit group ${name}` }))
  expect(dialog().getByRole('heading', { name: `Edit group · ${name}` })).toBeInTheDocument()
}

describe('GroupDialog', () => {
  setUpGroupsSuite()

  it.each([
    { option: 'Permanent', input: null, validity: { kind: 'permanent' } },
    { option: 'Until a date', input: null, validity: { kind: 'until_date', untilDate: '2026-10-30' } },
    { option: 'Every year until', input: ['Day and month', '30. 6.'], validity: { kind: 'yearly', untilMmdd: 630 } },
    { option: 'Months from joining', input: ['Number of months', '12'], validity: { kind: 'months', months: 12 } },
  ] as const)('creates a manual group valid "$option"', async ({ option, input, validity }) => {
    const { user, store } = renderGroups()
    await openNew(user)
    expect(dialog().getByRole('radio', { name: /Manually/ })).toBeChecked()
    expect(dialog().queryByRole('button', { name: 'Archive group' })).not.toBeInTheDocument()
    await pickKind(user, option)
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
    await user.type(dialog().getByLabelText('Day and month'), '30. 6.')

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
    await user.type(dialog().getByLabelText('Day and month'), '30. 6.')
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
    store.state.impact = { ...store.state.impact, recomputable: false, uniformValidUntil: null }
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
})
