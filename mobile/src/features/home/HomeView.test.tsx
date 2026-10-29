import { screen } from '@testing-library/react-native'

import { renderWithProviders } from 'src/test/render'

import { HomeView } from './HomeView'

describe('HomeView', () => {
  it('shows the signed-in placeholder', async () => {
    await renderWithProviders(<HomeView />)

    expect(screen.getByTestId('home.title')).toHaveTextContent('You are signed in.')
  })
})
