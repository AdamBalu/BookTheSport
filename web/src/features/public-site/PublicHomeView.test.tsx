import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { motion } from 'src/app/motion'
import { START_ROUTE } from 'src/app/routes'
import { jihCentre, severCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { bookingHandlers, squash } from 'src/test/mocks/booking.mock'
import {
  jihPublicSite,
  publicProductOf,
  publicProductsHandler,
  publicSiteFailsHandler,
  publicSiteHandler,
  severPublicSite,
  skriptPublicSite,
} from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { emotionCss } from 'src/test/viewport'

import { PublicHomeView } from './PublicHomeView'

import type { PublicSiteDto } from 'src/api/model'

const renderHome = (site: PublicSiteDto, options: Parameters<typeof renderWithProviders>[1] = {}) => {
  const authorization: (string | null)[] = []
  server.use(
    publicSiteHandler(site, (request) => {
      authorization.push(request.headers.get('Authorization'))
    }),
  )
  return { authorization, ...renderWithProviders(<PublicHomeView />, { signedIn: false, ...options }) }
}

// The `transform` of every emitted :active rule on one of the element's classes, also those under @media.
const pressedTransforms = (element: Element) => {
  const css = emotionCss()
  return Array.from(element.classList)
    .flatMap((name) => css.split(`.${name}:active{`).slice(1))
    .map((rule) => /(?:^|;)transform:([^;}]+)/u.exec(rule.split('}')[0] ?? '')?.[1] ?? '')
    .filter((transform) => transform !== '')
}

describe('PublicHomeView, which tiles lead', () => {
  const API = 'http://localhost/api'
  const asked = () => {
    const seen = { activities: 0, products: 0 }
    server.use(
      http.get(`${API}/booking/activities`, () => {
        seen.activities += 1
        return HttpResponse.json([squash])
      }),
      publicProductsHandler([publicProductOf()], () => {
        seen.products += 1
      }),
    )
    return seen
  }

  it('with Rezervace on: the sports as today, and no public products request', async () => {
    const seen = asked()
    renderHome(jihPublicSite)

    expect(await screen.findByRole('heading', { name: 'Book' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Book Squash' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Buy' })).not.toBeInTheDocument()
    expect(seen).toEqual({ activities: 1, products: 0 })
  })

  it('with Rezervace off: "Buy" and the products, no booking request and no "Book" anywhere', async () => {
    const seen = asked()
    renderHome(jihPublicSite, { centre: stenaCentre })

    expect(await screen.findByRole('heading', { name: 'Buy' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Buy 10 vstupů' })).toBeInTheDocument()
    expect(screen.queryByText(/\bBook\b/u)).not.toBeInTheDocument()
    expect(seen).toEqual({ activities: 0, products: 1 })
  })
})

describe('PublicHomeView', () => {
  it('shows the seeded centre: photos, identity, the map with its attribution, directions, contacts and texts', async () => {
    const { authorization } = renderHome(jihPublicSite)

    expect(await screen.findByRole('heading', { level: 1, name: jihCentre.name })).toBeInTheDocument()
    expect(screen.getByText('Squash, badminton, padel a tenis v Brně-Jihu')).toBeInTheDocument()
    expect(screen.getByText(/Rezervujte si čas online/)).toBeInTheDocument()
    const photos = within(screen.getByRole('region', { name: 'Photos of the centre' })).getAllByRole('img')
    expect(photos).toHaveLength(3)
    expect(photos[0]).toHaveAccessibleName('Photo of the centre 1 of 3')
    expect(screen.getByRole('img', { name: 'Map with the centre location' })).toHaveAttribute(
      'src',
      jihPublicSite.mapImage?.url,
    )
    expect(screen.getByRole('link', { name: '© OpenStreetMap contributors' })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/copyright',
    )
    expect(screen.getByText('Jižní 1234/5')).toBeInTheDocument()
    expect(screen.getByText('639 00 Brno · parkování zdarma')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Directions' })).toHaveAttribute(
      'href',
      'https://mapy.com/fnc/v1/route?end=16.6036,49.1659',
    )
    expect(screen.getByRole('link', { name: '+420 500 100 200' })).toHaveAttribute('href', 'tel:+420500100200')
    expect(screen.getByRole('link', { name: 'recepce@sportcentrum-jih.cz' })).toHaveAttribute(
      'href',
      'mailto:recepce@sportcentrum-jih.cz',
    )
    const texts = within(screen.getByRole('navigation', { name: 'Centre documents' }))
    expect(texts.getByRole('link', { name: 'Terms and cancellation policy' })).toHaveAttribute('href', '/terms')
    expect(texts.getByRole('link', { name: 'Operating rules' })).toHaveAttribute('href', '/rules')
    expect(texts.getByRole('link', { name: 'Privacy notice' })).toHaveAttribute('href', '/privacy')
    expect(authorization).toEqual([null])
  })

  it('shows only what a sparse centre has: no photos, map, directions, e-mail or texts (design §1)', async () => {
    renderHome(severPublicSite, { centre: severCentre })

    expect(await screen.findByText('Severná 8')).toBeInTheDocument()
    expect(screen.getByText('811 01 Bratislava')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '+421 220 900 100' })).toHaveAttribute('href', 'tel:+421220900100')
    expect(screen.getAllByText('SS')).not.toHaveLength(0)
    expect(screen.queryByRole('region', { name: 'Photos of the centre' })).not.toBeInTheDocument()
    expect(screen.queryByRole('img', { name: 'Map with the centre location' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Directions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /@/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Centre documents' })).not.toBeInTheDocument()
  })

  it('renders a tagline with markup as literal text (XC-19)', async () => {
    const { container } = renderHome(skriptPublicSite)

    expect(await screen.findByText('</script><img src=x onerror=alert(1)>')).toBeInTheDocument()
    expect(container.querySelector('img[src="x"]')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })

  it('offers a guest the sign-in, which returns to the start page', async () => {
    const { auth } = renderHome(jihPublicSite)

    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign in' }))

    expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: START_ROUTE } }))
  })

  it('has no sign-in for a signed-in user, whose token rides along', async () => {
    const { authorization } = renderHome(jihPublicSite, { signedIn: true })

    expect(await screen.findByRole('heading', { level: 1, name: jihCentre.name })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument()
    expect(authorization).toEqual(['Bearer test-access-token'])
  })

  it('tells when the details cannot be loaded', async () => {
    server.use(publicSiteFailsHandler)
    renderWithProviders(<PublicHomeView />, { signedIn: false })

    expect(await screen.findByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })

  it('builds the e-mail link without letting the stored address add mail headers', async () => {
    renderHome({ ...jihPublicSite, contactEmail: 'x?bcc=someone&subject=Hi@evil.cz' })

    const link = await screen.findByRole('link', { name: 'x?bcc=someone&subject=Hi@evil.cz' })
    expect(link).toHaveAttribute('href', 'mailto:x%3Fbcc%3Dsomeone%26subject%3DHi@evil.cz')
    expect(link.getAttribute('href')).not.toMatch(/[?&=]/u)
  })

  it('offers the keyboard and the arrows only when there is more than one photo', async () => {
    const { unmount } = renderHome(jihPublicSite)

    expect(await screen.findByRole('region', { name: 'Photos of the centre' })).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('button', { name: 'Previous photo' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Next photo' })).toBeEnabled()
    unmount()

    renderHome({ ...jihPublicSite, photos: jihPublicSite.photos.slice(0, 1) })
    expect(await screen.findByRole('region', { name: 'Photos of the centre' })).not.toHaveAttribute('tabindex')
    expect(screen.queryByRole('button', { name: 'Next photo' })).not.toBeInTheDocument()
  })

  it('counts the photos and keeps the arrows together in the corner, pressing in only by the press scale', async () => {
    renderHome(jihPublicSite)

    expect(await screen.findByText('1 / 3')).toBeInTheDocument()
    for (const name of ['Previous photo', 'Next photo']) {
      const arrow = screen.getByRole('button', { name })
      expect(getComputedStyle(arrow).transform).toMatch(/^(none)?$/u)
      const pressed = pressedTransforms(arrow)
      expect(pressed).toContain(`scale(${motion.pressScale.toString()})`)
      expect(pressed.every((transform) => /^(none|scale\([\d.]+\))$/u.test(transform))).toBe(true)
    }
  })

  it('puts booking first: the sport tiles come before the photos, the description and the details', async () => {
    server.use(...bookingHandlers())
    renderHome(jihPublicSite)

    const tile = await screen.findByRole('link', { name: 'Book Squash' })
    const photos = screen.getByRole('region', { name: 'Photos of the centre' })
    const description = screen.getByText(/Rezervujte si čas online/)
    const place = screen.getByRole('region', { name: 'Address' })
    const follows = (a: Element, b: Element) => a.compareDocumentPosition(b) === Node.DOCUMENT_POSITION_FOLLOWING
    expect(follows(tile, photos)).toBe(true)
    expect(follows(photos, description)).toBe(true)
    expect(follows(description, place)).toBe(true)
  })
})
