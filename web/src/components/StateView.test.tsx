import { Route, Routes } from 'react-router'
import { screen } from '@testing-library/react'

import { CustomerLayout } from 'src/app/CustomerLayout'
import { StaffLayout } from 'src/app/StaffLayout'
import { customerMe, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ErrorView } from './ErrorView'
import { NotFoundView } from './NotFoundView'

import type { ReactElement } from 'react'

const inLayout = (layout: ReactElement, page: ReactElement) =>
  renderWithProviders(
    <Routes>
      <Route element={layout}>
        <Route path="/page" element={page} />
      </Route>
    </Routes>,
    { route: '/page' },
  )

// The frame around the state's heading: the page-level main, or the first box in the shell's outlet.
const stateFrame = () => {
  const main = screen.getByRole('main')
  const outlet = main.firstElementChild
  return outlet?.contains(screen.getByRole('heading')) ? (outlet.firstElementChild ?? outlet) : main
}

describe('StateView as a page', () => {
  it('fills the viewport where no shell is around it (the boot fallback, the outer guards)', () => {
    renderWithProviders(<ErrorView />)

    expect(screen.getByRole('main')).toHaveStyle({ minHeight: '100dvh' })
  })

  it.each([
    ['customer', () => inLayout(<CustomerLayout />, <ErrorView />), customerMe],
    ['staff', () => inLayout(<StaffLayout />, <NotFoundView />), staffMe('centre_admin')],
  ])('fills the rest of the %s shell below its bars instead of the viewport', async (_, render, me) => {
    server.use(meHandler(() => me))
    render()

    expect(await screen.findByRole('heading')).toBeInTheDocument()
    expect(screen.getAllByRole('main')).toHaveLength(1)
    const frame = stateFrame()
    expect(frame).not.toBe(screen.getByRole('main'))
    expect(frame).not.toHaveStyle({ minHeight: '100dvh' })
    expect(frame).toHaveStyle({ flexGrow: '1' })
    expect(screen.getByRole('main')).toHaveStyle({ flexGrow: '1' })
  })
})
