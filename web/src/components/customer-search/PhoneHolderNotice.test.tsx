import { useState } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { hit, noHits, searchHandler } from 'src/test/mocks/customers.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { PhoneHolderNotice } from './PhoneHolderNotice'

const EVA_PHONE = '777 123 456'
const JANA_PHONE = '777 987 654'
const eva = hit('203', { firstName: 'Eva', lastName: 'Svobodová', matchedBy: 'phone', exact: true })
const jana = hit('204', { firstName: 'Jana', lastName: 'Nováková', matchedBy: 'phone', exact: true })

const Harness = ({ onPick }: { onPick: (id: string) => void }) => {
  const [phone, setPhone] = useState('')
  return (
    <>
      <input
        aria-label="Phone"
        value={phone}
        onChange={(event) => {
          setPhone(event.target.value)
        }}
      />
      <PhoneHolderNotice
        phone={phone}
        actionLabel="Take"
        onPick={(customer) => {
          onPick(customer.id)
        }}
      />
    </>
  )
}

const typePhone = (value: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Phone' }), { target: { value } })
}

describe('PhoneHolderNotice', () => {
  it("never offers the previous phone's holder while the new phone settles", async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const queries: string[] = []
    server.use(
      searchHandler(
        async (q) => {
          if (q === EVA_PHONE) return { total: 1, items: [eva] }
          await gate
          return { total: 1, items: [jana] }
        },
        (q) => queries.push(q),
      ),
    )
    const onPick = vi.fn()
    const user = userEvent.setup()
    renderWithProviders(<Harness onPick={onPick} />)

    typePhone(EVA_PHONE)
    expect(await screen.findByText(/Eva Svobodová/)).toBeInTheDocument()

    typePhone(JANA_PHONE)
    expect(screen.queryByText(/Eva Svobodová/)).not.toBeInTheDocument()
    await waitFor(() => {
      expect(queries).toContain(JANA_PHONE)
    })
    expect(screen.queryByText(/Eva Svobodová/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Take' })).not.toBeInTheDocument()

    release()
    expect(await screen.findByText(/Jana Nováková/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Take' }))
    expect(onPick).toHaveBeenCalledExactlyOnceWith(jana.id)
  })

  it('stays away when the settled phone has no holder', async () => {
    const queries: string[] = []
    server.use(
      searchHandler(
        (q) => (q === EVA_PHONE ? { total: 1, items: [eva] } : noHits()),
        (q) => queries.push(q),
      ),
    )
    renderWithProviders(<Harness onPick={vi.fn()} />)

    typePhone(EVA_PHONE)
    expect(await screen.findByText(/Eva Svobodová/)).toBeInTheDocument()

    typePhone(JANA_PHONE)
    await waitFor(() => {
      expect(queries).toContain(JANA_PHONE)
    })
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Take' })).not.toBeInTheDocument()
    })
  })
})
