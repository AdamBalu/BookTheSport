import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { Button } from 'src/components/Button'
import { MailIcon, PhoneIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { addressLines } from 'src/utils/address'
import { mailtoHref, telHref } from 'src/utils/contactLinks'
import { OSM_COPYRIGHT_URL, routeUrl } from 'src/utils/mapLinks'
import { formatPhone } from 'src/utils/phone'

import {
  Address,
  Attribution,
  ContactLink,
  ContactSection,
  InfoCaption,
  InfoCard,
  InfoSection,
  MapThumb,
  PlaceRow,
  PlaceText,
} from './PublicHomeDetails.styles'
import { PublicOpeningHours } from './PublicOpeningHours'
import { PublicOpeningHoursSkeleton } from './PublicOpeningHoursSkeleton'

import type { PublicOpeningHoursDto, PublicSiteDto } from 'src/api/model'

type Props = { site: PublicSiteDto; hours: PublicOpeningHoursDto | undefined; hoursPending: boolean }

// The one info card (mockup .ph-info): the hours (hidden when the centre has no week), the address with the static
// map and directions, then the contacts; only what the centre has (design §1).
export const PublicHomeDetails = ({ site, hours, hoursPending }: Props) => {
  const { t } = useTranslation()
  const { address, location, mapImage, contactPhone, contactEmail } = site
  const lines = address ? addressLines(address) : null
  const hasPlace = lines !== null || location !== null
  const hasContacts = contactPhone !== null || contactEmail !== null
  const hasHours = hours !== undefined && hours.week.length > 0
  if (!hoursPending && !hasHours && !hasPlace && !hasContacts) return null
  return (
    <InfoCard>
      <LoadSwap loading={hoursPending} skeleton={<PublicOpeningHoursSkeleton />}>
        {hasHours && <PublicOpeningHours hours={hours} />}
      </LoadSwap>
      {hasPlace && (
        <InfoSection aria-label={t('publicHome.place')}>
          <InfoCaption>{t('publicHome.place')}</InfoCaption>
          <PlaceRow>
            {mapImage && (
              <MapThumb src={mapImage.url} width={mapImage.width} height={mapImage.height} alt={t('publicHome.map')} />
            )}
            <PlaceText>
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
            </PlaceText>
          </PlaceRow>
          {mapImage && (
            <Attribution href={OSM_COPYRIGHT_URL} target="_blank" rel="noopener noreferrer">
              {t('publicHome.mapAttribution')}
            </Attribution>
          )}
        </InfoSection>
      )}
      {hasContacts && (
        <ContactSection aria-label={t('publicHome.contacts')}>
          <InfoCaption>{t('publicHome.contacts')}</InfoCaption>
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
        </ContactSection>
      )}
    </InfoCard>
  )
}
