import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CUSTOMERS_ROUTE } from 'src/app/routes'
import { freezeDate } from 'src/test/clock'
import { listExportFailsHandler, listExportHandler, retentionHandlers } from 'src/test/mocks/customerData.mock'
import { groupsStore, studenti } from 'src/test/mocks/customerGroups.mock'
import { duplicatesHandler, listHandler, pairs } from 'src/test/mocks/customersList.mock'
import { meHandler, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CustomersListView } from './CustomersListView'

import type { CustomerExportDto, MeDto } from 'src/api/model'

const withoutExport = (): MeDto => {
  const me = staffMe('reception')
  if (!me.staff) throw new Error('staff expected')
  return { ...me, staff: { ...me.staff, canExport: false } }
}

const renderList = (me: MeDto = staffMe('centre_admin')) => {
  server.use(
    meHandler(() => me),
    listHandler(),
    duplicatesHandler(() => pairs(0)),
    ...groupsStore().handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={CUSTOMERS_ROUTE} element={<CustomersListView />} />
    </Routes>,
    { route: CUSTOMERS_ROUTE },
  )
  return user
}

const stubDownload = () => {
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:csv'), revokeObjectURL: vi.fn() }))
  return vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
}

const pickPeriod = async (user: ReturnType<typeof userEvent.setup>, period: string) => {
  await user.click(await screen.findByRole('button', { name: /Time until anonymisation/ }))
  await user.click(await screen.findByRole('option', { name: period }))
}

describe('customer data on the customer list', () => {
  freezeDate('2026-10-30T10:00:00.000Z')
  beforeEach(() => {
    mockViewport('desktop')
    server.use(...retentionHandlers({ anonymiseAfterMonths: 36, nextRunCount: 3 }, () => 0), listExportHandler(0))
  })

  describe('Exportovat', () => {
    it('is for an admin and for reception with the permission, not for reception without it or support', async () => {
      renderList(staffMe('reception'))
      expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument()
    })

    it.each([
      ['reception without the permission', withoutExport()],
      ['platform support', supportMe],
    ])('is not offered to %s', async (_, me) => {
      renderList(me)
      await screen.findByRole('heading', { name: 'Customers' })
      await screen.findByRole('table', { name: 'Customers' })
      expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument()
    })

    it('exports the chosen group, saves the file under the api name and counts the rows', async () => {
      const click = stubDownload()
      const bodies: CustomerExportDto[] = []
      server.use(listExportHandler(612, (body) => bodies.push(body)))
      const user = renderList()

      await user.click(await screen.findByRole('button', { name: /^Customer group/ }))
      await user.click(await screen.findByRole('option', { name: studenti.name }))
      await user.click(screen.getByRole('button', { name: 'Export' }))

      expect(await screen.findByText('Export finished: 612 customers.')).toBeInTheDocument()
      expect(bodies).toEqual([{ groupId: studenti.id }])
      expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('bookthesport-customers-jih.csv')
    })

    it('shows the failure toast', async () => {
      stubDownload()
      server.use(listExportFailsHandler())
      const user = renderList()

      await user.click(await screen.findByRole('button', { name: 'Export' }))

      expect(await screen.findByText('The export failed. Please try again.')).toBeInTheDocument()
    })

    it('says that the search text does not apply while there is one', async () => {
      const user = renderList()
      expect(await screen.findByRole('button', { name: 'Export' })).toBeInTheDocument()
      expect(screen.queryByText(/search text does not apply/)).not.toBeInTheDocument()

      await user.type(screen.getByRole('textbox', { name: 'Search customers' }), 'Dvořák')
      expect(
        await screen.findByText('The export holds all customers. The search text does not apply to it.'),
      ).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: /^Customer group/ }))
      await user.click(await screen.findByRole('option', { name: studenti.name }))
      expect(
        await screen.findByText(
          `The export holds the whole ${studenti.name} group. The search text does not apply to it.`,
        ),
      ).toBeInTheDocument()
    })
  })

  describe('retention', () => {
    it("is a centre admin's, with the count and its unit", async () => {
      renderList()
      expect(await screen.findByText('Next run: 3 customers')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /Time until anonymisation/ })).toHaveTextContent('3 years')
    })

    it('is not shown to reception', async () => {
      renderList(staffMe('reception'))
      await screen.findByRole('button', { name: 'Export' })
      expect(screen.queryByRole('button', { name: /Time until anonymisation/ })).not.toBeInTheDocument()
    })

    it('saves a longer period directly and the count follows', async () => {
      const saved: number[] = []
      server.use(
        ...retentionHandlers(
          { anonymiseAfterMonths: 36, nextRunCount: 3 },
          () => 99,
          (months) => {
            saved.push(months)
            return { anonymiseAfterMonths: months, nextRunCount: 1 }
          },
        ),
      )
      const user = renderList()

      await pickPeriod(user, '5 years')

      expect(await screen.findByText('Next run: 1 customer')).toBeInTheDocument()
      expect(saved).toEqual([60])
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('saves a shorter period directly when nobody crosses it', async () => {
      const saved: number[] = []
      server.use(
        ...retentionHandlers(
          { anonymiseAfterMonths: 36, nextRunCount: 3 },
          () => 0,
          (months) => {
            saved.push(months)
            return { anonymiseAfterMonths: months, nextRunCount: 3 }
          },
        ),
      )
      const user = renderList()

      await pickPeriod(user, '2 years')

      await waitFor(() => {
        expect(saved).toEqual([24])
      })
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('asks first for a shorter period with people to anonymise; cancelling keeps the old value', async () => {
      const saved: number[] = []
      server.use(
        ...retentionHandlers(
          { anonymiseAfterMonths: 36, nextRunCount: 3 },
          () => 612,
          (months) => {
            saved.push(months)
            return { anonymiseAfterMonths: months, nextRunCount: 612 }
          },
        ),
      )
      const user = renderList()

      await pickPeriod(user, '1 year')
      const dialog = await screen.findByRole('dialog', { name: 'Shorten the time to 1 year?' })
      expect(dialog).toHaveTextContent('612 customers will be anonymised at the next run. This cannot be undone.')
      expect(screen.getByRole('button', { name: /Time until anonymisation/, hidden: true })).toHaveTextContent(
        '3 years',
      )

      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })
      expect(saved).toEqual([])
      expect(screen.getByRole('button', { name: /Time until anonymisation/ })).toHaveTextContent('3 years')

      await pickPeriod(user, '1 year')
      await user.click(
        within(await screen.findByRole('dialog', { name: 'Shorten the time to 1 year?' })).getByRole('button', {
          name: 'Shorten',
        }),
      )

      expect(await screen.findByText('Next run: 612 customers')).toBeInTheDocument()
      expect(saved).toEqual([12])
      await waitFor(
        () => {
          expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
        },
        { timeout: 4000 },
      )
    })

    it('shows the X on a failed save, a click saves again, and the count stays until it does', async () => {
      let fails = true
      const saved: number[] = []
      server.use(
        ...retentionHandlers(
          { anonymiseAfterMonths: 36, nextRunCount: 3 },
          () => 0,
          (months) => {
            saved.push(months)
            return fails ? null : { anonymiseAfterMonths: months, nextRunCount: 1 }
          },
        ),
      )
      const user = renderList()

      await pickPeriod(user, '5 years')
      const retry = await screen.findByRole('button', { name: 'Try saving again' })
      expect(screen.getByText('Next run: 3 customers')).toBeInTheDocument()

      fails = false
      await user.click(retry)

      expect(await screen.findByText('Next run: 1 customer')).toBeInTheDocument()
      expect(saved).toEqual([60, 60])
    })
  })
})
