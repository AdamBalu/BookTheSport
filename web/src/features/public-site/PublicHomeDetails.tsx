import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'

import { MailIcon, PhoneIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { addressLines } from 'src/utils/address'
import { mailtoHref, telHref } from 'src/utils/contactLinks'
import { OSM_COPYRIGHT_URL, routeUrl } from 'src/utils/mapLinks'
import { formatPhone } from 'src/utils/phone'

import {
  Address,
  Attribution,
  ContactLink,
  Details,
  MapFigure,
  MapImage,
  PlaceCard,
  PlaceRow,
} from './PublicHomeView.styles'
import { PublicOpeningHours } from './PublicOpeningHours'
import { PublicOpeningHoursSkeleton } from './PublicOpeningHoursSkeleton'

import type { PublicOpeningHoursDto, PublicSiteDto } from 'src/api/model'

type Props = { site: PublicSiteDto; hours: PublicOpeningHoursDto | undefined; hoursPending: boolean }

// Mockup .grid3: the hours card (hidden when the centre has no week), the address card with the static map and
// directions, then the contacts.
export const PublicHomeDetails = ({ site, hours, hoursPending }: Props) => {
  const { t } = useTranslation()
  const { address, location, mapImage, contactPhone, contactEmail } = site
  const lines = address ? addressLines(address) : null
  const hasPlace = lines !== null || location !== null
  const hasContacts = contactPhone !== null || contactEmail !== null
  const hasHours = hours !== undefined && hours.week.length > 0
  if (!hoursPending && !hasHours && !hasPlace && !hasContacts) return null
  return (
    <Details>
      {hoursPending && <PublicOpeningHoursSkeleton />}
      {hasHours && <PublicOpeningHours hours={hours} />}
      {hasPlace && (
        <PlaceCard component="section" aria-label={t('publicHome.place')}>
          {mapImage && (
            <MapFigure>
              <MapImage src={mapImage.url} width={mapImage.width} height={mapImage.height} alt={t('publicHome.map')} />
              <figcaption>
                <Attribution href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer">
                  {t('publicHome.mapAttribution')}
                </Attribution>
              </figcaption>
            </MapFigure>
          )}
          <PlaceRow>
            <Address>
              {lines?.title && <Typography variant="subtitle1">{lines.title}</Typography>}
              {lines?.caption && (
                <Typography variant="caption" component="p">
                  {lines.caption}
                </Typography>
              )}
            </Address>
            {location && (
              <Button variant="text" size="small" href={routeUrl(location)} target="_blank" rel="noopener noreferrer">
                {t('publicHome.navigate')}
              </Button>
            )}
          </PlaceRow>
        </PlaceCard>
      )}
      {hasContacts && (
        <ListSurface as="section" aria-label={t('publicHome.contacts')}>
          {contactPhone && (
            <ContactLink href={telHref(contactPhone)}>
              <PhoneIcon />
              {formatPhone(contactPhone)}
            </ContactLink>
          )}
          {contactEmail && (
            <ContactLink href={mailtoHref(contactEmail)}>
              <MailIcon />
              {contactEmail}
            </ContactLink>
          )}
        </ListSurface>
      )}
    </Details>
  )
}
