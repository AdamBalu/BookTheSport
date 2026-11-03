import { fireEvent, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { recordFormData } from 'src/test/formData'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  jihLook,
  logoUploadFailsHandler,
  logoUploadHandler,
  lookCheckFailsThenHandler,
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

const renderLook = (look = jihLook) => {
  server.use(
    meHandler(() => staffMe('centre_admin')),
    siteHandler(() => look),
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

// The value a scoped preview variable has now (the preview's global style is replaced on every palette change).
const previewAccent = (scheme: 'light' | 'dark') =>
  [...emotionCss().matchAll(new RegExp(`--pv-${scheme}-palette-primary-main:(#[0-9A-F]{6})`, 'g'))].at(-1)?.[1]

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('LookView', () => {
  it("shows the centre's look with its contrast verdicts and nothing to publish yet", async () => {
    renderLook()

    expect(await screen.findByRole('heading', { name: 'Look', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('#0F7C6E · dark mode #35B3A1')).toBeInTheDocument()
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
    expect(await screen.findByText('#0F7C6E · dark mode #35B3A1')).toBeInTheDocument()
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
      logoUploadHandler(),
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

  it('keeps the preview on the last readable palette and never puts its variables on the page root', async () => {
    renderLook()
    await screen.findByText('Fresh snow')
    expect(previewAccent('light')).toBe('#0F7C6E')
    expect(previewAccent('dark')).toBe('#35B3A1')

    await pickAccent('#d9534f')
    expect(await screen.findByText('You tried #D9534F')).toBeInTheDocument()
    expect(previewAccent('light')).toBe('#0F7C6E')

    await pickAccent('#dd5652')
    expect(await screen.findByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
    expect(previewAccent('light')).toBe('#DD5652')
    expect(previewAccent('dark')).toBe('#F08A82')

    const rootRules = emotionCss()
      .split('}')
      .filter((rule) => /(^|[\s,]):root|(^|[\s,])\.(dark|light)\b/.test(rule.split('{')[0] ?? ''))
    expect(rootRules.filter((rule) => rule.includes('--pv-'))).toEqual([])
    expect(document.documentElement).not.toHaveClass('dark')
    expect(screen.getByText(/Customer booking preview \(Fresh snow\): main colour #DD5652/)).toBeInTheDocument()
  })

  it('describes each colour by its caption and verdict', async () => {
    renderLook()

    expect(await screen.findByLabelText('Main colour')).toHaveAccessibleDescription(
      /#0F7C6E · dark mode #35B3A1 Contrast OK 5\.2\s:\s1/,
    )
  })

  it('drops an answer that arrives after the colours changed again', async () => {
    renderLook()
    server.use(lookCheckHandler(undefined, { '#D9534F': 800 }))

    await pickAccent('#d9534f')
    await pause(400)
    await pickAccent('#dd5652')

    expect(await screen.findByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
    await pause(700)
    expect(screen.queryByText('You tried #D9534F')).not.toBeInTheDocument()
    expect(screen.getByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
  })

  it('says it is checking, and offers a retry when the check fails', async () => {
    let failing = true
    const user = renderLook()
    server.use(lookCheckFailsThenHandler(() => failing))

    await pickAccent('#dd5652')
    expect(await screen.findByText('Checking the contrast…')).toBeInTheDocument()
    expect(publishButton()).toBeDisabled()
    expect(await screen.findByText('The contrast could not be checked.')).toBeInTheDocument()
    expect(publishButton()).toBeDisabled()

    failing = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
    await waitFor(() => {
      expect(publishButton()).toBeEnabled()
    })
  })

  it('keeps publish disabled while a logo uploads and while the look publishes', async () => {
    mockViewport('desktop')
    recordFormData()
    const user = renderLook()
    server.use(
      logoUploadHandler(400),
      publishLookHandler(() => undefined, 400),
    )

    await user.upload(
      await screen.findByLabelText(/Drop a new logo here/),
      new File(['png'], 'logo.png', { type: 'image/png' }),
    )
    expect(await screen.findByText('Uploading the logo…')).toBeInTheDocument()
    expect(publishButton()).toBeDisabled()

    await waitFor(() => {
      expect(publishButton()).toBeEnabled()
    })
    await user.click(publishButton())
    expect(publishButton()).toHaveAttribute('aria-busy', 'true')
    expect(await screen.findByText('The look is published')).toBeInTheDocument()
  })

  it('will not publish while the current logo cannot be identified, until a new one is uploaded', async () => {
    recordFormData()
    const user = renderLook({ ...jihLook, logoDocumentId: null })
    server.use(logoUploadHandler())

    expect(
      await screen.findByText(
        'We could not identify the current logo, so the look cannot be published now. Upload the logo again.',
      ),
    ).toBeInTheDocument()
    await pickAccent('#dd5652')
    expect(await screen.findByText('#DD5652 · dark mode #F08A82')).toBeInTheDocument()
    expect(publishButton()).toBeDisabled()

    await user.upload(
      screen.getByLabelText(/Drop a new logo here/),
      new File(['png'], 'logo.png', { type: 'image/png' }),
    )

    await waitFor(() => {
      expect(publishButton()).toBeEnabled()
    })
  })

  it('refuses a logo of another type or over 2 MB without uploading it', async () => {
    const uploads: unknown[] = []
    const user = renderLook()
    server.events.on('request:start', ({ request }) => {
      if (request.url.endsWith('/logo-uploads')) uploads.push(request.url)
    })

    fireEvent.drop(await screen.findByLabelText(/Drop a new logo here/), {
      dataTransfer: { files: [new File(['text'], 'logo.txt', { type: 'text/plain' })] },
    })
    expect(await screen.findByText('This file type cannot be uploaded.')).toBeInTheDocument()

    await user.upload(
      screen.getByLabelText(/Drop a new logo here/),
      new File([new Uint8Array(2 * 1024 * 1024 + 1)], 'logo.png', { type: 'image/png' }),
    )
    expect(await screen.findByText('The file is too large.')).toBeInTheDocument()
    expect(uploads).toEqual([])
    server.events.removeAllListeners()
  })
})
