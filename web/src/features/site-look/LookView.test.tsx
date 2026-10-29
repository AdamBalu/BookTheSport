import { fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { recordFormData } from 'src/test/formData'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  jihLook,
  logoUploadFailsHandler,
  logoUploadHandler,
  lookCheckHandler,
  publishLookFailsHandler,
  publishLookHandler,
  siteHandler,
  uploadedLogo,
} from 'src/test/mocks/site.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { emotionCss, mockViewport } from 'src/test/viewport'

import { LookView } from './LookView'

import type { UpdateSiteLookDto } from 'src/api/model'

const renderLook = () => {
  server.use(
    meHandler(() => staffMe('centre_admin')),
    siteHandler(),
    lookCheckHandler(),
  )
  const user = userEvent.setup()
  renderWithProviders(<LookView />)
  return user
}

const publishButton = () => screen.getByRole('button', { name: 'Publish look' })

const pickAccent = async (value: string) => {
  fireEvent.input(await screen.findByLabelText('Main colour'), { target: { value } })
}

describe('LookView', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("shows the centre's look with its contrast verdicts and nothing to publish yet", async () => {
    renderLook()

    expect(await screen.findByRole('heading', { name: 'Look', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('#0F7C6E · dark mode #35B3A1')).toBeInTheDocument()
    expect(screen.getByText('Contrast OK 5.2 : 1')).toBeInTheDocument()
    expect(screen.getByText('#F2C14E · dark text on it')).toBeInTheDocument()
    expect(screen.getByText('Contrast OK 10.7 : 1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Font pair: Manrope · Manrope' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Public centre details/ })).toHaveAttribute('href', '/admin/look/details')
    expect(publishButton()).toBeDisabled()
  })

  it('rejects an unreadable colour, offers the nearest readable shade and publishes it', async () => {
    const published: UpdateSiteLookDto[] = []
    const user = renderLook()
    server.use(publishLookHandler((body) => published.push(body)))

    await pickAccent('#d9534f')

    expect(await screen.findByText('You tried #D9534F')).toBeInTheDocument()
    expect(
      screen.getByText(
        'White text has a contrast of 3.9 : 1, dark text 4.3 : 1. Readable text needs at least 4.5 : 1.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Cannot be used')).toBeInTheDocument()
    expect(screen.getByText('Nearest readable shade: #DD5652, contrast 4.5 : 1')).toBeInTheDocument()
    expect(screen.getByText('#0F7C6E · dark mode #35B3A1')).toBeInTheDocument()
    expect(publishButton()).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Use #DD5652' }))

    expect(await screen.findByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
    expect(screen.queryByText('You tried #D9534F')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(publishButton()).toBeEnabled()
    })
    await user.click(publishButton())

    expect(await screen.findByText('The look is published')).toBeInTheDocument()
    expect(published).toEqual([
      {
        accent: '#DD5652',
        secondary: '#F2C14E',
        fontPair: 'manrope',
        logoDocumentId: 'd0c00000-0000-4000-8000-000000000001',
      },
    ])
  })

  it('previews an uploaded logo at once and publishes it with the chosen font pair', async () => {
    const published: UpdateSiteLookDto[] = []
    mockViewport('desktop')
    const parts = recordFormData()
    const logo = new File(['png'], 'logo.png', { type: 'image/png' })
    const user = renderLook()
    server.use(
      logoUploadHandler,
      publishLookHandler((body) => published.push(body)),
    )

    const picker = await screen.findByLabelText(/Drop a new logo here/)
    await user.upload(picker, logo)

    await waitFor(() => {
      expect(screen.getAllByRole('presentation')[0]).toHaveAttribute('src', uploadedLogo.url)
    })
    expect(parts).toEqual([['file', logo]])
    await user.click(screen.getByRole('button', { name: 'Font pair: Manrope · Manrope' }))
    await user.click(await screen.findByRole('option', { name: /Outfit · Inter/ }))
    await user.click(publishButton())

    await waitFor(() => {
      expect(published).toEqual([
        { ...published[0], fontPair: 'outfit_inter', logoDocumentId: uploadedLogo.documentId },
      ])
    })
  })

  it('says what to change in a refused SVG logo', async () => {
    recordFormData()
    const user = renderLook()
    server.use(logoUploadFailsHandler('SVG_NOT_SUPPORTED', ['text']))

    await user.upload(
      await screen.findByLabelText(/Drop a new logo here/),
      new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }),
    )

    expect(await screen.findByText('Convert the text in the logo to outlines, or upload a PNG.')).toBeInTheDocument()
  })

  it('shows the api error when publishing fails', async () => {
    const user = renderLook()
    server.use(publishLookFailsHandler('BRAND_COLOUR_UNREADABLE'))

    await pickAccent('#dd5652')
    await waitFor(() => {
      expect(publishButton()).toBeEnabled()
    })
    await user.click(publishButton())

    expect(await screen.findByText('This colour cannot be used: text on it would not be readable.')).toBeInTheDocument()
  })

  it('draws the preview phones in the draft palette under their own scoped variables', async () => {
    renderLook()

    expect(await screen.findByText('Fresh snow')).toBeInTheDocument()
    expect(screen.getByText('Winter night')).toBeInTheDocument()
    const css = emotionCss()
    expect(css).toContain(`--pv-light-palette-primary-main:${jihLook.check.palette?.light.accent ?? ''}`)
    expect(css).toContain(`--pv-dark-palette-primary-main:${jihLook.check.palette?.dark.accent ?? ''}`)
    expect(document.documentElement).not.toHaveClass('dark')
  })
})
