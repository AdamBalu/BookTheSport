import { useForm } from 'react-hook-form'
import { Trans, useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey, useMeCreateProfile } from 'src/api/endpoints/me/me'
import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { CentreLogo } from 'src/components/CentreLogo'
import { FormTextField } from 'src/components/form/FormTextField'
import { SelectableCard } from 'src/components/form/SelectableCard'
import { Grid2 } from 'src/components/Grid2'
import { InfoIcon } from 'src/components/icons/icons'
import { InfoNote } from 'src/components/InfoNote'
import { PhoneAppBar } from 'src/components/PhoneAppBar'
import { ShowTermsButton } from 'src/components/ShowTermsButton'
import { currentLanguage } from 'src/i18n/language'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { phoneOrNull, profileCompleteSchema, type ProfileCompleteValues } from './account.schema'
import { Column, Heading, Stack } from './ProfileCompleteView.styles'

import type { MeDto } from 'src/api/model'

// Onboarding at this centre (AUTH-1, GDPR-3): names from the sign-in, phone, the required terms and optional marketing.
export const ProfileCompleteForm = ({ me, returnTo }: { me: MeDto; returnTo: string }) => {
  const { t, i18n } = useTranslation()
  const centre = useCentre()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { enqueueSnackbar } = useSnackbar()
  const { control, handleSubmit, setError } = useForm<ProfileCompleteValues>({
    resolver: zodResolver(profileCompleteSchema),
    defaultValues: {
      firstName: me.account.firstName ?? '',
      lastName: me.account.lastName ?? '',
      phone: '',
      acceptTerms: false,
      marketingConsent: false,
    },
  })
  const createProfile = useMeCreateProfile()

  const onSubmit = handleSubmit((values) => {
    createProfile.mutate(
      {
        data: {
          firstName: values.firstName,
          lastName: values.lastName,
          phone: phoneOrNull(values.phone),
          language: currentLanguage(i18n),
          acceptTerms: true,
          marketingConsent: values.marketingConsent,
        },
      },
      {
        onSuccess: ({ claimed, deskProfileHint, ...profile }) => {
          queryClient.setQueriesData<MeDto>(
            { queryKey: getMeGetQueryKey() },
            (cached) => cached && { ...cached, profile, claimableProfile: false },
          )
          enqueueSnackbar(t(claimed ? 'account.complete.claimed' : 'account.complete.created'), { variant: 'success' })
          if (deskProfileHint) enqueueSnackbar(t('account.complete.deskHint'), { variant: 'info', persist: true })
          void navigate(returnTo, { replace: true })
          void queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'INVALID_PHONE') {
            setError('phone', { message: 'errors.INVALID_PHONE' }, { shouldFocus: true })
          } else if (code === 'PROFILE_EXISTS') {
            // Created meanwhile (another tab, a double submit): the profile is there, so open it.
            void queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
            void navigate(returnTo, { replace: true })
          } else {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
          }
        },
      },
    )
  })

  return (
    <Column noValidate onSubmit={(event) => void onSubmit(event)}>
      <PhoneAppBar>
        <CentreLogo />
      </PhoneAppBar>
      <Heading>
        <Typography variant="h1">{t('account.complete.title')}</Typography>
        <Typography variant="caption" component="p">
          {t('account.complete.subtitle', { centre: centre.name })}
        </Typography>
      </Heading>
      {me.claimableProfile && (
        <InfoNote tone="accent">
          <InfoIcon />
          <Typography variant="caption" color="textPrimary">
            {t('account.complete.claimable')}
          </Typography>
        </InfoNote>
      )}
      <Stack>
        <Grid2>
          <FormTextField
            control={control}
            name="firstName"
            label={t('account.field.firstName')}
            autoComplete="given-name"
          />
          <FormTextField
            control={control}
            name="lastName"
            label={t('account.field.lastName')}
            autoComplete="family-name"
          />
        </Grid2>
        <FormTextField
          control={control}
          name="phone"
          type="tel"
          inputMode="tel"
          label={t('account.field.phone')}
          autoComplete="tel"
        />
      </Stack>
      <Stack>
        <SelectableCard control={control} name="acceptTerms">
          <Trans i18nKey="account.complete.terms" components={{ b: <b />, centre: <span>{centre.name}</span> }} />
        </SelectableCard>
        <ShowTermsButton />
        <SelectableCard control={control} name="marketingConsent">
          {t('account.complete.marketing')}
        </SelectableCard>
      </Stack>
      <Button type="submit" fullWidth loading={createProfile.isPending}>
        {t('account.complete.submit')}
      </Button>
    </Column>
  )
}
