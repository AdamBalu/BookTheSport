import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { recordFormData } from 'src/test/formData'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import {
  gate,
  jihDetails,
  photo,
  photoOrderFailsHandler,
  photoUploadFailsHandler,
  photoUploadFailsWithoutBodyHandler,
  siteStore,
} from 'src/test/mocks/siteDetails.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { SiteDetailsView } from './SiteDetailsView'

const renderPhotos = (photos?: ReturnType<typeof photo>[]) => {
  const store = siteStore(jihDetails, photos)
  server.use(
    meHandler(() => staffMe('centre_admin')),
    ...store.handlers,
  )
  const user = userEvent.setup()
  renderWithProviders(<SiteDetailsView />)
  return { user, store }
}

const photosCard = async () => within(await screen.findByRole('region', { name: 'Photos' }))
const photoFile = () => new File(['jpeg'], 'kurt.jpg', { type: 'image/jpeg' })

describe('PhotosCard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows the photos in their order with their positions', async () => {
    renderPhotos()
    const card = await photosCard()

    expect(card.getByText('3 of 12')).toBeInTheDocument()
    expect(
      card.getAllByRole('button', { name: /^Photo \d of 3$/ }).map((tile) => tile.getAttribute('aria-label')),
    ).toEqual(['Photo 1 of 3', 'Photo 2 of 3', 'Photo 3 of 3'])
    expect(card.getByRole('button', { name: 'Remove photo 1' })).toBeInTheDocument()
    expect(card.getByLabelText('Add a photo')).toBeInTheDocument()
  })

  it('uploads a photo and adds it to the grid', async () => {
    const parts = recordFormData()
    const file = photoFile()
    const { user, store } = renderPhotos()
    const card = await photosCard()

    await user.upload(card.getByLabelText('Add a photo'), file)

    expect(await screen.findByText('The photo is added')).toBeInTheDocument()
    expect(parts).toEqual([['file', file]])
    expect(store.requests.uploads).toBe(1)
    expect(await card.findByText('4 of 12')).toBeInTheDocument()
  })

  it('moves a photo by tapping it and then its new place', async () => {
    const { user, store } = renderPhotos()
    const card = await photosCard()

    await user.click(card.getByRole('button', { name: 'Photo 1 of 3' }))
    expect(card.getByRole('button', { name: 'Photo 1 of 3' })).toHaveAttribute('aria-pressed', 'true')
    expect(card.getByRole('status')).toHaveTextContent('Photo 1 is picked. Choose the place to move it to.')
    await user.click(card.getByRole('button', { name: 'Photo 3 of 3' }))

    expect(card.getByRole('status')).toHaveTextContent('The photo is now in place 3.')
    await waitFor(() => {
      expect(store.requests.orders).toEqual([[12, 13, 11]])
    })
    expect(card.getByRole('button', { name: 'Photo 1 of 3' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('moves a photo by dragging it onto another', async () => {
    const { store } = renderPhotos()
    const card = await photosCard()
    const tiles = card.getAllByRole('listitem')
    const [first, , third] = tiles

    if (!first || !third) throw new Error('three photos expected')
    fireEvent.dragStart(third, { dataTransfer: { effectAllowed: 'none' } })
    fireEvent.dragOver(first)
    fireEvent.drop(first)

    await waitFor(() => {
      expect(store.requests.orders).toEqual([[13, 11, 12]])
    })
  })

  it('removes a photo', async () => {
    const { user, store } = renderPhotos()
    const card = await photosCard()

    await user.click(card.getByRole('button', { name: 'Remove photo 2' }))

    expect(await screen.findByText('The photo is removed')).toBeInTheDocument()
    expect(store.requests.deleted).toEqual([12])
    expect(await card.findByText('2 of 12')).toBeInTheDocument()
  })

  it('offers no upload once the centre has 12 photos and says why', async () => {
    renderPhotos(Array.from({ length: 12 }, (_, index) => photo(30 + index, index)))
    const card = await photosCard()

    expect(card.getByText('12 of 12')).toBeInTheDocument()
    expect(card.queryByLabelText('Add a photo')).not.toBeInTheDocument()
    expect(
      card.getByText('The centre has 12 photos, it cannot have more. Remove one to add a new one.'),
    ).toBeInTheDocument()
  })

  it('rolls a refused order back and says the order was reloaded', async () => {
    const { user } = renderPhotos()
    const card = await photosCard()
    server.use(photoOrderFailsHandler('PHOTO_ORDER_MISMATCH'))
    const firstSrc = card.getByRole('button', { name: 'Photo 1 of 3' }).querySelector('img')?.getAttribute('src')

    await user.click(card.getByRole('button', { name: 'Photo 1 of 3' }))
    await user.click(card.getByRole('button', { name: 'Photo 3 of 3' }))

    expect(await screen.findByText('We have reloaded the order.')).toBeInTheDocument()
    await waitFor(() => {
      expect(card.getByRole('button', { name: 'Photo 1 of 3' }).querySelector('img')).toHaveAttribute('src', firstSrc)
    })
  })

  it('drops a picked photo on Escape wherever the focus is', async () => {
    const { user } = renderPhotos()
    const card = await photosCard()

    await user.click(card.getByRole('button', { name: 'Photo 2 of 3' }))
    expect(card.getByRole('button', { name: 'Photo 2 of 3' })).toHaveAttribute('aria-pressed', 'true')
    await user.click(screen.getByRole('heading', { name: 'Public centre details' }))
    await user.keyboard('{Escape}')

    expect(card.getByRole('button', { name: 'Photo 2 of 3' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('keeps the add tile in place, busy, while a photo uploads', async () => {
    recordFormData()
    const { user, store } = renderPhotos()
    const card = await photosCard()
    const upload = gate()
    store.holds.upload = upload.promise

    await user.upload(card.getByLabelText('Add a photo'), photoFile())

    expect(card.getByLabelText('Add a photo')).toHaveAttribute('aria-disabled', 'true')
    expect(card.getByText('Add a photo').closest('label')).toHaveAttribute('aria-busy', 'true')
    expect(card.getByRole('status')).toHaveTextContent('Uploading the photo')
    upload.open()
    expect(await card.findByText('4 of 12')).toBeInTheDocument()
    expect(card.getByLabelText('Add a photo')).toHaveAttribute('aria-disabled', 'false')
  })

  it('moves focus to the next photo after a removal, or to the add tile after the last one', async () => {
    const { user } = renderPhotos()
    const card = await photosCard()

    await user.click(card.getByRole('button', { name: 'Remove photo 2' }))
    await waitFor(() => {
      expect(card.getByRole('button', { name: 'Photo 2 of 2' })).toHaveFocus()
    })

    await user.click(card.getByRole('button', { name: 'Remove photo 2' }))
    await waitFor(() => {
      expect(card.getByLabelText('Add a photo')).toHaveFocus()
    })
  })

  it('reads a body-less 413 from a proxy as a photo that is too large', async () => {
    recordFormData()
    const { user } = renderPhotos()
    const card = await photosCard()
    server.use(photoUploadFailsWithoutBodyHandler(413))

    await user.upload(card.getByLabelText('Add a photo'), photoFile())

    expect(await screen.findByText('The photo is too large, it can be at most 10 MB.')).toBeInTheDocument()
  })

  it.each([
    ['IMAGE_TOO_SMALL', 400, 'The photo is too small, it needs at least 800 px on its longer side.'],
    ['FILE_TYPE_NOT_ALLOWED', 400, 'Upload the photo as JPG, PNG or WebP.'],
    ['FILE_TOO_LARGE', 413, 'The photo is too large, it can be at most 10 MB.'],
    ['PHOTO_LIMIT_REACHED', 400, 'The centre cannot have more photos.'],
    ['IMAGE_UNREADABLE', 400, 'The image could not be read.'],
  ] as const)('says why the api refused the photo (%s)', async (code, status, copy) => {
    recordFormData()
    const { user } = renderPhotos()
    const card = await photosCard()
    server.use(photoUploadFailsHandler(code, status))

    await user.upload(card.getByLabelText('Add a photo'), photoFile())

    expect(await screen.findByText(copy)).toBeInTheDocument()
    expect(card.getByText('3 of 12')).toBeInTheDocument()
  })
})
