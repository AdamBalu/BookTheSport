import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from 'src/test/render'

const loadLauncher = async (env: { DEV: boolean; VITE_TEST_GUIDE: string }) => {
  vi.stubEnv('DEV', env.DEV)
  vi.stubEnv('VITE_TEST_GUIDE', env.VITE_TEST_GUIDE)
  vi.resetModules()
  const { TestGuideLauncher } = await import('./TestGuideLauncher')
  return TestGuideLauncher
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('TestGuideLauncher', () => {
  it('renders nothing in a build without the flag', async () => {
    const TestGuideLauncher = await loadLauncher({ DEV: false, VITE_TEST_GUIDE: '' })
    renderWithProviders(<TestGuideLauncher />, { signedIn: false })

    expect(screen.queryByRole('button', { name: 'How to test' })).not.toBeInTheDocument()
  })

  it('opens the testing guide from the button when the flag is set', async () => {
    const TestGuideLauncher = await loadLauncher({ DEV: false, VITE_TEST_GUIDE: 'true' })
    renderWithProviders(<TestGuideLauncher />, { signedIn: false })

    await userEvent.click(await screen.findByRole('button', { name: 'How to test' }))

    const panel = await screen.findByRole('dialog', { name: 'How to test' })
    expect(panel).toHaveTextContent('How to test BookTheSport yourself')
    expect(screen.getByRole('heading', { name: '1. Before you start' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy test-reception' })).toBeInTheDocument()
  })
})
