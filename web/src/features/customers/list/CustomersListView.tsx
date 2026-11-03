import { useTranslation } from 'react-i18next'
import { generatePath, useNavigate } from 'react-router'
import { Skeleton, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useCustomerListGetAll } from 'src/api/endpoints/customer-desk/customer-desk'
import { CUSTOMER_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { CaptionNote } from 'src/components/CaptionNote'
import { NewCustomerDialog } from 'src/components/customer-search/NewCustomerDialog'
import { searchQueryOf } from 'src/components/customer-search/useCustomerSearch'
import { LockIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { useItemDialog } from 'src/components/useItemDialog'

import { mayExport } from '../mayExport'
import { MergeDialog, type MergePair } from '../merge/MergeDialog'
import { CustomerRows } from './CustomerRows'
import { FilterRow } from './CustomersListView.styles'
import { DuplicatesBanner } from './DuplicatesBanner'
import { ExportButton } from './ExportButton'
import { GroupFilter } from './GroupFilter'
import { ImportedVouchers } from './ImportedVouchers'
import { ListSearchField } from './ListSearchField'
import { RetentionCaption } from './RetentionCaption'
import { useCustomerListPlace } from './useCustomerListPlace'
import { useFilterGroups } from './useFilterGroups'

const LIST_PAGE_SIZE = 50

// screen-admin-customers (D5): the centre's customers by name, narrowed by the search (2+ characters) and a group,
// the possible duplicates above them for staff, and the audit line under them. Platform support (G-S3) gets the
// search and the rows only: the groups list is not one of its four reads.
export const CustomersListView = () => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const place = useCustomerListPlace()
  const { text, setText, query, groupId } = place
  // A desk write's `['POST', '/customers/list']` prefix refreshes the page on screen; the previous rows stay until the
  // next page or filter is in.
  const rows = useCustomerListGetAll(
    { q: query, groupId: groupId ?? undefined, pageSize: LIST_PAGE_SIZE, pageNumber: place.pageNumber },
    { query: { placeholderData: keepPreviousData, retry: false } },
  )
  const staff = useMe().data?.staff ?? null
  const groups = useFilterGroups(staff !== null)
  const merge = useItemDialog<MergePair>()
  const creating = useItemDialog<string>()
  const centreTotal = rows.data?.centreTotal
  const canExport = mayExport(staff)
  const groupName = groups.find((group) => group.id === groupId)?.name

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('customers.title')}</Typography>
          <Typography variant="caption" component="p">
            <LoadSwap
              inline
              loading={centreTotal === undefined}
              skeleton={<Skeleton variant="text" width={mockupTokens.customersList.skeletonTotal} />}
            >
              {t('customersList.total', { count: centreTotal })}
            </LoadSwap>
          </Typography>
        </TitleBlock>
        {canExport && <ExportButton groupId={groupId} />}
      </PageHeader>
      <FilterRow>
        <ListSearchField value={text} onChange={setText} />
        {staff && <GroupFilter groups={groups} value={groupId} onChange={place.setGroup} />}
      </FilterRow>
      {canExport && searchQueryOf(text) !== '' && (
        <Typography variant="caption" component="p">
          {groupName
            ? t('customers.export.searchIgnoredGroup', { group: groupName })
            : t('customers.export.searchIgnored')}
        </Typography>
      )}
      {staff && (
        <DuplicatesBanner
          onMerge={(pair) => {
            merge.show([pair.a, pair.b])
          }}
        />
      )}
      <CustomerRows
        rows={rows}
        pageNumber={place.pageNumber}
        targetForPage={place.targetForPage}
        onPage={place.goToPage}
        query={query}
        group={groups.find((group) => group.id === groupId)}
        onClearGroup={() => {
          place.setGroup(null)
        }}
        onNewCustomer={
          staff
            ? () => {
                creating.show(searchQueryOf(text))
              }
            : undefined
        }
      />
      <ImportedVouchers />
      {staff && hasStaffRole(staff.role, 'centre_admin') && <RetentionCaption />}
      <CaptionNote>
        <LockIcon />
        <span>{t(staff ? 'customersList.audit' : 'customersList.supportAudit')}</span>
      </CaptionNote>
      {staff && <MergeDialog open={merge.open} pair={merge.item} onClose={merge.close} />}
      {staff && (
        <NewCustomerDialog
          open={creating.open}
          query={creating.item ?? ''}
          onClose={creating.close}
          onCreated={(customer) => {
            void navigate(generatePath(CUSTOMER_ROUTE, { customerId: customer.id }))
          }}
        />
      )}
    </PageStack>
  )
}
