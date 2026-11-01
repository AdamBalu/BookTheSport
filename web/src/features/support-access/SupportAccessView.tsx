import { useTranslation } from 'react-i18next'
import { Card, Typography } from '@mui/material'

import { useSupportGrantsGetAll } from 'src/api/endpoints/support-grants/support-grants'
import { Button } from 'src/components/Button'
import { EmptyBlock } from 'src/components/EmptyBlock'
import { AlertIcon, ShieldIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { StateView } from 'src/components/StateView'

import { ActiveGrantCard } from './ActiveGrantCard'
import { PendingRequestCard } from './PendingRequestCard'
import { SupportAccessSkeleton } from './SupportAccessSkeleton'
import { Section } from './SupportAccessView.styles'
import { SupportHistoryTable } from './SupportHistoryTable'

import type { ReactNode } from 'react'
import type { SupportGrantDto } from 'src/api/model'

const Group = ({ label, children }: { label: string; children: ReactNode }) => (
  <Section>
    <Typography variant="subtitle1" component="h2">
      {label}
    </Typography>
    {children}
  </Section>
)

const byState = (grants: SupportGrantDto[], ...states: SupportGrantDto['state'][]) =>
  grants.filter((grant) => states.includes(grant.state))

// screen-admin-support-access (XC-20, G-S1): the centre admin answers platform support's requests for read-only
// access to the customers: pending ones first, then the active grant, then the history; each section only when it
// has something, the empty state when nothing was ever asked.
export const SupportAccessView = () => {
  const { t } = useTranslation()
  const grants = useSupportGrantsGetAll()

  const body = () => {
    if (grants.isPending) return null
    if (grants.isError)
      return (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('supportAccess.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button loading={grants.isFetching} onClick={() => void grants.refetch()}>
              {t('common.action.reload')}
            </Button>
          }
        />
      )
    if (grants.data.length === 0)
      return (
        <Card>
          <EmptyBlock>
            <ShieldIcon />
            <Typography variant="subtitle1" component="p">
              {t('supportAccess.empty')}
            </Typography>
          </EmptyBlock>
        </Card>
      )
    const pending = byState(grants.data, 'pending')
    const active = byState(grants.data, 'active')
    const history = byState(grants.data, 'expired', 'declined', 'revoked')
    return (
      <>
        {pending.length > 0 && (
          <Group label={t('supportAccess.pending.label')}>
            {pending.map((grant) => (
              <PendingRequestCard key={grant.id} grant={grant} />
            ))}
          </Group>
        )}
        {active.length > 0 && (
          <Group label={t('supportAccess.active.label')}>
            {active.map((grant) => (
              <ActiveGrantCard key={grant.id} grant={grant} />
            ))}
          </Group>
        )}
        {history.length > 0 && (
          <Group label={t('supportAccess.history.label')}>
            <SupportHistoryTable grants={history} />
          </Group>
        )}
      </>
    )
  }

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('supportAccess.title')}</Typography>
          <Typography variant="caption" component="p">
            {t('supportAccess.subtitle')}
          </Typography>
        </TitleBlock>
      </PageHeader>
      <LoadSwap loading={grants.isPending} skeleton={<SupportAccessSkeleton />}>
        {body()}
      </LoadSwap>
    </PageStack>
  )
}
