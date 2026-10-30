import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FieldRow } from 'src/components/form/FieldRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { HomeIcon } from 'src/components/icons/icons'
import { SectionCard } from 'src/components/SectionCard'

import { MapImage, MapPlaceholder } from './SiteDetailsView.styles'

import type { SiteDetailsValues } from './siteDetails.schema'
import type { Control } from 'react-hook-form'
import type { ImageDto } from 'src/api/model'

type AddressCardProps = { control: Control<SiteDetailsValues>; mapImage: ImageDto | null }

// Mockup "Adresa a mapa": the address, the map point and the map image the api draws from it on save.
export const AddressCard = ({ control, mapImage }: AddressCardProps) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('siteDetails.address.title')}>
      <FormTextField
        control={control}
        name="addressStreet"
        label={t('siteDetails.address.street')}
        autoComplete="off"
        onSurface
      />
      <FieldRow postalCode>
        <FormTextField
          control={control}
          name="addressPostalCode"
          label={t('siteDetails.address.postalCode')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="addressCity"
          label={t('siteDetails.address.city')}
          autoComplete="off"
          onSurface
        />
      </FieldRow>
      <FormTextField control={control} name="addressNote" label={t('siteDetails.address.note')} onSurface />
      <FieldRow>
        <FormTextField
          control={control}
          name="latitude"
          label={t('siteDetails.location.latitude')}
          inputMode="decimal"
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="longitude"
          label={t('siteDetails.location.longitude')}
          inputMode="decimal"
          autoComplete="off"
          onSurface
        />
      </FieldRow>
      {mapImage ? (
        <MapImage
          src={mapImage.url}
          width={mapImage.width}
          height={mapImage.height}
          alt={t('siteDetails.location.mapAlt')}
        />
      ) : (
        <MapPlaceholder>
          <HomeIcon />
          {t('siteDetails.location.mapPlaceholder')}
        </MapPlaceholder>
      )}
      <Typography variant="caption" component="p">
        {t('siteDetails.location.mapCaption')}
      </Typography>
    </SectionCard>
  )
}
