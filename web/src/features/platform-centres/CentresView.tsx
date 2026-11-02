import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import {
  usePlatformCentresGetAll,
  usePlatformCentresGetSummary,
  useSupportRequestsGetMine,
} from 'src/api/endpoints/platform/platform'
import { platformCentresGetAllQuerySearchMax } from 'src/api/zod/platform/platform.zod'
import { Button } from 'src/components/Button'
import { AlertIcon, BuildingIcon, PlusIcon, SearchIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PillChip } from 'src/components/PillChip.styles'
import { StateView } from 'src/components/StateView'

import { centresSummary } from './centre.format'
import { CentreModulesDialog } from './CentreModulesDialog'
import { CentresTable } from './CentresTable'
import { CentresTableSkeleton } from './CentresTableSkeleton'
import { FilterChips, SearchField, Toolbar } from './CentresView.styles'
import { CreateCentreDialog } from './CreateCentreDialog'
import { InviteAdminDialog } from './InviteAdminDialog'
import { ResetAdminTwoFactorDialog } from './ResetAdminTwoFactorDialog'
import { RestoreDialog } from './RestoreDialog'
import { SupportRequestDialog } from './SupportRequestDialog'

import type { CentreStatus, PlatformCentreDto } from 'src/api/model'

// Every centre on one page; the api's page size is far above any platform's centre count for now.
const CENTRES_PAGE_SIZE = 100

type StatusFilter = 'all' | CentreStatus
const FILTERS: StatusFilter[] = ['all', 'active', 'suspended', 'prelive']

// screen-platform-centres: the operator's list of centres with their domain and status; create, suspend, resume
// and invite an administrator. Aggregates and configuration only, never customer data (PLT-1, PLT-2).
export const CentresView = () => {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [creating, setCreating] = useState(false)
  const [modulesOf, setModulesOf] = useState<PlatformCentreDto | null>(null)
  const [inviting, setInviting] = useState<PlatformCentreDto | null>(null)
  const [restoring, setRestoring] = useState<PlatformCentreDto | null>(null)
  const [requesting, setRequesting] = useState<PlatformCentreDto | null>(null)
  const [resettingAdmin, setResettingAdmin] = useState<PlatformCentreDto | null>(null)
  const query = search.trim()
  const centres = usePlatformCentresGetAll(
    {
      pageSize: CENTRES_PAGE_SIZE,
      ...(query !== '' && { search: query }),
      ...(filter !== 'all' && { status: filter }),
    },
    { query: { placeholderData: keepPreviousData } },
  )
  const summary = usePlatformCentresGetSummary().data
  const openRequestCentreIds = new Set(
    (useSupportRequestsGetMine().data ?? [])
      .filter((request) => request.state === 'pending' || request.state === 'active')
      .map((request) => request.centre.id),
  )

  return (
    <>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('platform.centres.title')}</Typography>
          {summary && (
            <Typography variant="caption" component="p">
              {centresSummary(summary, t)}
            </Typography>
          )}
        </TitleBlock>
        <Button
          size="small"
          startIcon={<PlusIcon />}
          onClick={() => {
            setCreating(true)
          }}
        >
          {t('platform.centres.create')}
        </Button>
      </PageHeader>
      <Toolbar>
        <SearchField
          value={search}
          onChange={(event) => {
            setSearch(event.target.value)
          }}
          placeholder={t('platform.centres.search.placeholder')}
          startAdornment={<SearchIcon />}
          inputProps={{
            type: 'search',
            'aria-label': t('platform.centres.search.label'),
            maxLength: platformCentresGetAllQuerySearchMax,
          }}
        />
        <FilterChips role="group" aria-label={t('platform.centres.filter.label')}>
          {FILTERS.map((value) => (
            <PillChip
              key={value}
              aria-pressed={filter === value}
              onClick={() => {
                setFilter(value)
              }}
            >
              {t(`platform.centres.filter.${value}`)}
            </PillChip>
          ))}
        </FilterChips>
      </Toolbar>
      {centres.isError && (
        <StateView
          inline
          tone="warning"
          icon={<AlertIcon />}
          title={t('platform.centres.loadError')}
          message={t('common.error.retryLater')}
          action={
            <Button
              loading={centres.isFetching}
              onClick={() => {
                void centres.refetch()
              }}
            >
              {t('common.action.reload')}
            </Button>
          }
        />
      )}
      <LoadSwap loading={centres.isPending} skeleton={<CentresTableSkeleton />}>
        {centres.isSuccess &&
          (centres.data.data.length === 0 && filter === 'all' && query === '' && !centres.isPlaceholderData ? (
            <StateView
              inline
              tone="accent"
              icon={<BuildingIcon />}
              title={t('platform.centres.none.title')}
              message={t('platform.centres.none.body')}
            />
          ) : centres.data.data.length === 0 ? (
            <StateView
              inline
              tone="accent"
              icon={<SearchIcon />}
              title={t('platform.centres.empty.title')}
              message={t('platform.centres.empty.body')}
            />
          ) : (
            <CentresTable
              centres={centres.data.data}
              onModules={setModulesOf}
              onInvite={setInviting}
              onRestore={setRestoring}
              onRequestSupport={setRequesting}
              onResetAdmin={setResettingAdmin}
              openRequestCentreIds={openRequestCentreIds}
            />
          ))}
      </LoadSwap>
      <CreateCentreDialog
        open={creating}
        onClose={() => {
          setCreating(false)
        }}
      />
      <CentreModulesDialog
        centre={modulesOf}
        onClose={() => {
          setModulesOf(null)
        }}
      />
      <InviteAdminDialog
        centre={inviting}
        onClose={() => {
          setInviting(null)
        }}
      />
      <RestoreDialog
        centre={restoring}
        onClose={() => {
          setRestoring(null)
        }}
      />
      <SupportRequestDialog
        centre={requesting}
        onClose={() => {
          setRequesting(null)
        }}
      />
      <ResetAdminTwoFactorDialog
        centre={resettingAdmin}
        onClose={() => {
          setResettingAdmin(null)
        }}
      />
    </>
  )
}
