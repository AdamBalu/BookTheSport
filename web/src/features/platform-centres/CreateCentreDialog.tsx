import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { usePlatformCentresCreate } from 'src/api/endpoints/platform/platform'
import { AppDialog } from 'src/components/AppDialog'
import { CaptionNote } from 'src/components/CaptionNote'
import { FieldRow } from 'src/components/form/FieldRow'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Label } from 'src/components/form/FormTextField.styles'
import { Grid2 } from 'src/components/Grid2'
import { Grid3 } from 'src/components/Grid3'
import { MailIcon } from 'src/components/icons/icons'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { usePlatformMe } from 'src/platform/usePlatformMe'
import { errorMessageKey } from 'src/utils/apiError'

import { TIME_ZONES } from './centre.format'
import {
  CREATE_CENTRE_DEFAULTS,
  createCentreFieldErrors,
  createCentreSchema,
  type CreateCentreValues,
  type DomainMode,
  toCreateCentreDto,
} from './createCentre.schema'
import { AddressGroup, BaseDomain, InlineSegment, SubdomainRow } from './CreateCentreDialog.styles'
import { useCentresRefresh } from './useCentresRefresh'

import type { Currency, Language } from 'src/api/model'

const CURRENCIES: Currency[] = ['CZK', 'EUR']
const LANGUAGES: Language[] = ['cs', 'en']
const TIME_ZONE_OPTIONS = TIME_ZONES.map((zone) => ({ value: zone, label: zone }))

type CreateCentreDialogProps = { open: boolean; onClose: () => void }

// screen-platform-centres, second state: a new centre with its address, booking address, first administrator and
// regional defaults. The centre gets the base look; the administrator an invitation.
export const CreateCentreDialog = ({ open, onClose }: CreateCentreDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const refresh = useCentresRefresh()
  const createCentre = usePlatformCentresCreate()
  const centreBaseDomain = usePlatformMe().data?.centreBaseDomain ?? ''
  const { control, handleSubmit, reset, setError } = useForm<CreateCentreValues>({
    resolver: zodResolver(createCentreSchema),
    defaultValues: CREATE_CENTRE_DEFAULTS,
  })
  const domainMode = useWatch({ control, name: 'domainMode' })

  const close = () => {
    reset(CREATE_CENTRE_DEFAULTS)
    onClose()
  }

  const onSubmit = handleSubmit((values) => {
    createCentre.mutate(
      { data: toCreateCentreDto(values) },
      {
        onSuccess: (centre) => {
          if (centre.adminStatus === 'invited') {
            enqueueSnackbar(t('platform.centres.toast.created', { name: centre.name, email: values.firstAdminEmail }), {
              variant: 'success',
            })
          } else {
            enqueueSnackbar(t('platform.centres.toast.createdNoInvite'), { variant: 'warning', persist: true })
          }
          close()
        },
        onError: (error) => {
          const fieldErrors = createCentreFieldErrors(error)
          fieldErrors.forEach(({ field, message }, index) => {
            setError(field, { message }, { shouldFocus: index === 0 })
          })
          if (fieldErrors.length === 0) enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: () => void refresh(),
      },
    )
  })

  return (
    <AppDialog
      wide
      open={open}
      onClose={close}
      title={t('platform.create.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('platform.create.submit')}
      submitting={createCentre.isPending}
    >
      <Grid2 stackOnPhone>
        <FormTextField control={control} name="name" label={t('platform.create.name')} autoComplete="off" onSurface />
        <FormTextField
          control={control}
          name="addressStreet"
          label={t('platform.create.street')}
          autoComplete="off"
          onSurface
        />
      </Grid2>
      <FieldRow postalCode>
        <FormTextField
          control={control}
          name="addressPostalCode"
          label={t('platform.create.postalCode')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="addressCity"
          label={t('platform.create.city')}
          autoComplete="off"
          onSurface
        />
      </FieldRow>
      <AddressGroup>
        <Label as="span">{t('platform.create.bookingAddress')}</Label>
        <InlineSegment>
          <Controller
            name="domainMode"
            control={control}
            render={({ field }) => (
              <SegmentedControl<DomainMode>
                label={t('platform.create.bookingAddress')}
                value={field.value}
                onChange={field.onChange}
                onSurface
                options={[
                  { value: 'subdomain', label: t('platform.create.subdomainOnly') },
                  { value: 'custom', label: t('platform.create.withCustomDomain') },
                ]}
              />
            )}
          />
        </InlineSegment>
        <SubdomainRow>
          <FormTextField
            control={control}
            name="slug"
            label={t('platform.create.subdomain')}
            hiddenLabel
            autoComplete="off"
            onSurface
          />
          <BaseDomain>.{centreBaseDomain}</BaseDomain>
        </SubdomainRow>
        {domainMode === 'custom' && (
          <FormTextField
            control={control}
            name="customDomain"
            label={t('platform.create.customDomain')}
            hiddenLabel
            autoComplete="off"
            onSurface
          />
        )}
        <Typography variant="caption" component="p">
          {t('platform.create.domainCaption')}
        </Typography>
      </AddressGroup>
      <FormTextField
        control={control}
        name="firstAdminEmail"
        type="email"
        inputMode="email"
        label={t('platform.create.adminEmail')}
        autoComplete="off"
        onSurface
      />
      <Grid3>
        <FormSegmentField
          control={control}
          name="currency"
          label={t('platform.create.currency')}
          options={CURRENCIES.map((currency) => ({ value: currency, label: currency }))}
          onSurface
        />
        <FormSelectField
          control={control}
          name="defaultLanguage"
          label={t('platform.create.language')}
          options={LANGUAGES.map((language) => ({ value: language, label: t(`languages.${language}`) }))}
          onSurface
        />
        <FormSelectField
          control={control}
          name="timezone"
          label={t('platform.create.timezone')}
          options={TIME_ZONE_OPTIONS}
          onSurface
        />
      </Grid3>
      <CaptionNote>
        <MailIcon />
        {t('platform.create.footer')}
      </CaptionNote>
    </AppDialog>
  )
}
