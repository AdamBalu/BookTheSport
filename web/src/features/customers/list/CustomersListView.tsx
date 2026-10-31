import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, useLocation, useNavigate } from 'react-router'
import { Typography } from '@mui/material'

import { CUSTOMER_ROUTE } from 'src/app/routes'
import { hasStaffRole } from 'src/auth/staffRole'
import { useMe } from 'src/auth/useMe'
import { useDebouncedValue } from 'src/common/useDebouncedValue'
import { CaptionNote } from 'src/components/CaptionNote'
import { NewCustomerDialog } from 'src/components/customer-search/NewCustomerDialog'
import { isSearchable, searchQueryOf } from 'src/components/customer-search/useCustomerSearch'
import { LockIcon } from 'src/components/icons/icons'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'
import { useItemDialog } from 'src/components/useItemDialog'

import { mayExport } from '../mayExport'
import { MergeDialog, type MergePair } from '../merge/MergeDialog'
import { CustomerRows } from './CustomerRows'
import { useCustomerRows } from './customersList.queries'
import { FilterRow } from './CustomersListView.styles'
import { DuplicatesBanner } from './DuplicatesBanner'
import { ExportButton } from './ExportButton'
import { GroupFilter } from './GroupFilter'
import { ListSearchField } from './ListSearchField'
import { RetentionCaption } from './RetentionCaption'
import { useFilterGroups } from './useFilterGroups'

const LIST_DEBOUNCE_MS = 250

// "Celý seznam" hands its query over in router state, never the URL.
const carriedQuery = (state: unknown) =>
  typeof state === 'object' && state !== null && 'query' in state && typeof state.query === 'string' ? state.query : ''

// screen-admin-customers (D5): the centre's customers by name, narrowed by the search (2+ characters) and a group,
// the possible duplicates above them for staff, and the audit line under them. Platform support (G-S3) gets the
// search and the rows only: the groups list is not one of its four reads.
export const CustomersListView = () => {
  const { t } = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const [text, setText] = useState(() => carriedQuery(location.state))
  const [groupId, setGroupId] = useState<string | null>(null)
  const settled = useDebouncedValue(searchQueryOf(text), LIST_DEBOUNCE_MS)
  const query = isSearchable(settled) ? settled : undefined
  const rows = useCustomerRows({ q: query, groupId: groupId ?? undefined })
  const staff = useMe().data?.staff ?? null
  const groups = useFilterGroups(staff !== null)
  const merge = useItemDialog<MergePair>()
  const creating = useItemDialog<string>()
  const centreTotal = rows.data?.pages[0]?.centreTotal
  const canExport = mayExport(staff)
  const groupName = groups.find((group) => group.id === groupId)?.name

  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('customers.title')}</Typography>
          {centreTotal !== undefined && (
            <Typography variant="caption" component="p">
              {t('customersList.total', { count: centreTotal })}
            </Typography>
          )}
        </TitleBlock>
        {canExport && <ExportButton groupId={groupId} />}
      </PageHeader>
      <FilterRow>
        <ListSearchField value={text} onChange={setText} />
        {staff && <GroupFilter groups={groups} value={groupId} onChange={setGroupId} />}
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
        query={query}
        group={groups.find((group) => group.id === groupId)}
        onClearGroup={() => {
          setGroupId(null)
        }}
        onNewCustomer={
          staff
            ? () => {
                creating.show(searchQueryOf(text))
              }
            : undefined
        }
      />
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
