import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { benefitStore, multiSport, septemberReport, studentConfirmations } from 'src/test/mocks/benefitCards.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { BenefitReport } from './BenefitReport'
import { reportMonths } from './reportMonths'

const SEPTEMBER = 'September 2026'
const NOW = new Date('2026-10-20T10:00:00Z')

const renderReport = (store = benefitStore(undefined, { '2026-09': septemberReport })) => {
  server.use(...store.handlers)
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
  renderWithProviders(<BenefitReport providers={[multiSport, studentConfirmations]} />)
  return { user, store }
}

const csvButton = () => screen.getByRole('button', { name: /Download CSV/ })
const row = async (name: string) => within((await screen.findByText(name)).closest('tr') as HTMLElement)

describe('BenefitReport', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('lists each provider with its activities, the figures from the api and the unresolved count', async () => {
    renderReport()

    const provider = await row('MultiSport')
    expect(provider.getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      'MultiSport',
      '49',
      '119',
      '2',
      expect.stringContaining('450'),
    ])
    const squash = await row('Squash')
    expect(squash.getByRole('cell', { name: '37' })).toBeInTheDocument()
    expect(screen.getByText('Unresolved visits: 3')).toBeInTheDocument()
    expect(screen.getByText(new RegExp(`^${SEPTEMBER} · Only visits confirmed at check-in`))).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Left to pay' })).toBeInTheDocument()
  })

  it('marks a provider that is off but has visits in the month', async () => {
    renderReport()

    const off = await row('Studentská potvrzení')
    expect(off.getByText('Off')).toBeInTheDocument()
    expect((await row('MultiSport')).queryByText('Off')).not.toBeInTheDocument()
  })

  it('downloads the CSV of the chosen month through the signed-in client', async () => {
    const createObjectURL = vi.fn(() => 'blob:visits')
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const { user, store } = renderReport()

    await row('MultiSport')
    await user.click(csvButton())

    await waitFor(() => {
      expect(store.csvMonths).toEqual(['2026-09'])
    })
    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1)
    })
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe('benefit-visits-2026-09.csv')
    vi.unstubAllGlobals()
  })

  it('shows one line for an empty month, the CSV disabled and the unresolved count still there', async () => {
    const store = benefitStore(undefined, { '2026-09': { month: '2026-09', unresolved: 1, providers: [] } })
    renderReport(store)

    expect(await screen.findByText('No visits in this month')).toBeInTheDocument()
    expect(csvButton()).toBeDisabled()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.getByText('Unresolved visits: 1')).toBeInTheDocument()
  })

  it('reads another month from the dropdown', async () => {
    mockViewport('desktop')
    const { user } = renderReport()

    await row('MultiSport')
    await user.click(screen.getByRole('button', { name: new RegExp(SEPTEMBER) }))
    await user.click(await screen.findByRole('option', { name: 'August 2026' }))

    expect(await screen.findByText('No visits in this month')).toBeInTheDocument()
    expect(screen.queryByText('Unresolved visits: 3')).not.toBeInTheDocument()
  })

  it('shows an error with "Try again" that loads the month again', async () => {
    const store = benefitStore(undefined, { '2026-09': septemberReport })
    store.state.reportStatus = 500
    const { user } = renderReport(store)

    expect(await screen.findByText('The report could not be loaded')).toBeInTheDocument()
    expect(csvButton()).toBeDisabled()

    store.state.reportStatus = undefined
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('cell', { name: '119' })).toBeInTheDocument()
  })

  it('offers 24 months in the centre calendar, whatever the browser zone', () => {
    const months = reportMonths('Europe/Prague', new Date('2026-10-31T23:30:00Z'))

    expect(months).toHaveLength(24)
    expect(months[0]).toBe('2026-11')
    expect(months[1]).toBe('2026-10')
    expect(months[23]).toBe('2024-12')
  })
})
