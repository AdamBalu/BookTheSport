import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerCardGetQueryKey,
  getCustomerDuplicatesGetAllQueryKey,
  useCustomerDuplicatesDismiss,
  useCustomerDuplicatesGetAll,
} from 'src/api/endpoints/customer-desk/customer-desk'
import { Button } from 'src/components/Button'
import { MergeIcon } from 'src/components/icons/icons'
import { PaperButton } from 'src/components/PaperButton'
import { errorMessageKey } from 'src/utils/apiError'
import { formatPhone } from 'src/utils/phone'

import { Banner, BannerText } from './CustomersListView.styles'

import type { DuplicatePairDto, ProfileSideDto } from 'src/api/model'

// The banner names one pair at a time; the total is the count.
const FIRST_PAIR = { pageSize: 1 }

const nameOf = (side: ProfileSideDto) => `${side.firstName} ${side.lastName}`

// G-L2: the newest possible duplicate pair (same phone) with the count. "Není duplicita" dismisses it for good and the
// next pair takes its place; "Sloučit" opens MergeDialog. With none left the banner is not drawn.
export const DuplicatesBanner = ({ onMerge }: { onMerge: (pair: DuplicatePairDto) => void }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const duplicates = useCustomerDuplicatesGetAll(FIRST_PAIR)
  const dismiss = useCustomerDuplicatesDismiss()
  const pair = duplicates.data?.data[0]
  if (!duplicates.data || !pair) return null
  const names = { a: nameOf(pair.a), b: nameOf(pair.b) }

  const onDismiss = () => {
    dismiss.mutate(
      { data: { profileIds: [pair.a.id, pair.b.id] } },
      {
        onSuccess: () => {
          enqueueSnackbar(t('customersList.duplicates.dismissed', names), { variant: 'success' })
        },
        onError: (error) => {
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: () => {
          for (const queryKey of [
            getCustomerDuplicatesGetAllQueryKey(),
            getCustomerCardGetQueryKey(pair.a.id),
            getCustomerCardGetQueryKey(pair.b.id),
          ])
            void queryClient.invalidateQueries({ queryKey })
        },
      },
    )
  }

  return (
    <Banner tone="warning" role="region" aria-label={t('customersList.duplicates.label')}>
      <MergeIcon />
      <BannerText>
        <Typography variant="subtitle1">
          {t('customersList.duplicates.title', { count: duplicates.data.total })}
        </Typography>
        <Typography variant="caption" component="p">
          {t('customersList.duplicates.pair', { ...names, phone: pair.a.phoneE164 && formatPhone(pair.a.phoneE164) })}
        </Typography>
      </BannerText>
      <Button variant="text" size="small" onClick={onDismiss} loading={dismiss.isPending}>
        {t('customersList.duplicates.dismiss')}
      </Button>
      <PaperButton
        size="small"
        onClick={() => {
          onMerge(pair)
        }}
      >
        {t('customersList.duplicates.merge')}
      </PaperButton>
    </Banner>
  )
}
