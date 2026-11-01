import { screen, within } from '@testing-library/react'

import {
  archivedGroups,
  clenove,
  groupsStore,
  juniori,
  membershipGroup,
  seniori,
  studenti,
  vsichni,
  vsLiga,
} from 'src/test/mocks/customerGroups.mock'
import { renderGroups, setUpGroupsSuite } from 'src/test/renderCustomerGroups'

const row = async (name: string) => within((await screen.findByText(name)).closest('tr') as HTMLElement)

describe('CustomerGroupsView', () => {
  setUpGroupsSuite()

  it('reads a membership group by its way in, with no raw key (G-V12)', async () => {
    renderGroups(groupsStore([vsichni, membershipGroup]))

    const members = await row(membershipGroup.name)
    expect(members.getByText('By membership')).toBeInTheDocument()
    expect(members.getByText('The customer buys a membership')).toBeInTheDocument()
    expect(members.getByText('By the membership')).toBeInTheDocument()
  })

  it('lists the groups with their way in, validity and members; the default group is locked', async () => {
    renderGroups()

    expect(await screen.findByRole('heading', { name: 'Customer groups', level: 1 })).toBeInTheDocument()
    const everyone = await row(vsichni.name)
    expect(everyone.getByText('Default')).toBeInTheDocument()
    expect(everyone.getByText('Every customer, automatically')).toBeInTheDocument()
    expect(everyone.getByText('Permanent')).toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
    expect(everyone.getByText('4,812')).toBeInTheDocument()
    expect(everyone.queryByRole('button')).not.toBeInTheDocument()

    const students = await row(studenti.name)
    expect(students.getByText('Verified at reception')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-accentTint)',
      color: 'var(--mui-palette-accentStrong)',
    })
    expect(students.getByText('Reception checks a document')).toBeInTheDocument()
    expect(students.getByText('Until the document expires')).toBeInTheDocument()
    expect(students.getByRole('button', { name: 'Edit group Studenti' })).toBeInTheDocument()

    const members = await row(clenove.name)
    expect(members.getByText('Manually')).toHaveStyle({
      backgroundColor: 'var(--mui-palette-background-default)',
      color: 'var(--mui-palette-text-secondary)',
    })
    expect(members.getByText('Assigned by an admin or reception')).toBeInTheDocument()
    expect((await row(vsLiga.name)).getByText('Until 30/06/2027')).toBeInTheDocument()
    expect((await row(seniori.name)).getByText('94')).toBeInTheDocument()
  })

  it('keeps archived groups behind their tail and restores one', async () => {
    const { user, store } = renderGroups(groupsStore([vsichni, studenti, juniori]))

    await user.click(await screen.findByRole('button', { name: 'Archived (1)' }))
    expect(screen.getByText('Manually · 12 months from joining · 7 members')).toBeInTheDocument()
    expect(screen.getByText('Archived')).toHaveStyle({ color: 'var(--mui-palette-text-secondary)' })
    expect(screen.queryByRole('button', { name: 'Edit group Junioři' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Restore group Junioři' }))

    expect(await screen.findByText('The group Junioři is restored.')).toBeInTheDocument()
    expect(store.sent('POST', `/api/pricing/customer-groups/${juniori.id}/restore`)).toHaveLength(1)
    expect(await screen.findByRole('button', { name: 'Edit group Junioři' })).toBeInTheDocument()
  })

  it('lists every archived group, past the first page of the list', async () => {
    const { user } = renderGroups(groupsStore([vsichni, studenti, ...archivedGroups(230)]))

    await user.click(await screen.findByRole('button', { name: 'Archived (230)' }))
    expect(screen.getByText('Archiv 229')).toBeInTheDocument()
  })

  it('shows a failed restore as the api copy', async () => {
    const store = groupsStore([vsichni, juniori])
    store.state.failNext = { status: 409, code: 'PRICING_LIMIT_REACHED' }
    const { user } = renderGroups(store)

    await user.click(await screen.findByRole('button', { name: 'Archived (1)' }))
    await user.click(screen.getByRole('button', { name: 'Restore group Junioři' }))

    expect(
      await screen.findByText('You have reached the limit: at most 20 customer groups and 30 price lists per sport.'),
    ).toBeInTheDocument()
  })

  it('is for centre admins only: reception gets the forbidden page, an admin the list', async () => {
    renderGroups(groupsStore(), 'reception')
    expect(await screen.findByText('You do not have access to this page.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Customer groups' })).not.toBeInTheDocument()

    renderGroups()
    expect(await screen.findByRole('heading', { name: 'Customer groups', level: 1 })).toBeInTheDocument()
  })
})
