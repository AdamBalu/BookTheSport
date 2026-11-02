import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'

import { jihCentre, noOffersCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { usePassesTab } from './usePassesTab'
import { WalletHeader } from './WalletHeader'

import type { ReactElement } from 'react'
import type { CentreContextDto } from 'src/api/model'

const HOLDINGS_URL = 'http://localhost/api/me/holdings'

const holdingsAnswer = (asked = vi.fn()) => {
  server.use(
    http.get(HOLDINGS_URL, () => {
      asked()
      return HttpResponse.json({ passes: [], memberships: [], vouchers: [{ id: 'held' }] })
    }),
  )
  return asked
}

const modulesOff = (centre: CentreContextDto, ...names: ('passes' | 'vouchers' | 'credit')[]) => ({
  ...centre,
  modules: { ...centre.modules, ...Object.fromEntries(names.map((name) => [name, false])) },
})

const tabOf = (centre: CentreContextDto) => {
  let tab: ReturnType<typeof usePassesTab> | undefined
  const Probe = (): ReactElement | null => {
    tab = usePassesTab()
    return null
  }
  renderWithProviders(<Probe />, { centre })
  return () => tab
}

describe('usePassesTab with the modules', () => {
  it('asks for nothing and is not there with Permanentky and Poukazy off, whatever someone holds', async () => {
    const asked = holdingsAnswer()
    const tab = tabOf(modulesOff(noOffersCentre, 'passes', 'vouchers'))

    expect(tab()).toMatchObject({ shown: false, known: true, failed: false })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(asked).not.toHaveBeenCalled()
  })

  it('still asks, as today, with a module on and nothing on offer', async () => {
    const asked = holdingsAnswer()
    const tab = tabOf(noOffersCentre)

    await waitFor(() => {
      expect(tab()?.shown).toBe(true)
    })
    expect(asked).toHaveBeenCalled()
  })
})

describe('WalletHeader', () => {
  const switchOf = () => screen.queryByRole('navigation', { name: 'Credit' })

  it('has the switch with both sides there', () => {
    renderWithProviders(<WalletHeader title="Credit" />, { centre: jihCentre })

    expect(switchOf()).toBeInTheDocument()
  })

  it('has no switch with Kredit off', () => {
    renderWithProviders(<WalletHeader title="Passes" />, { centre: stenaCentre })

    expect(screen.getByRole('heading', { name: 'Passes', level: 1 })).toBeInTheDocument()
    expect(switchOf()).not.toBeInTheDocument()
  })

  it('has no switch with the passes side off', () => {
    renderWithProviders(<WalletHeader title="Credit" />, { centre: modulesOff(jihCentre, 'passes', 'vouchers') })

    expect(switchOf()).not.toBeInTheDocument()
  })
})
