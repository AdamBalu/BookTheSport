import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { PageHeader, TitleBlock } from 'src/components/PageHeader.styles'
import { PageStack } from 'src/components/PageStack'

// screen-admin-customers: the header and the desk search; the list and its filter come with the customer list task.
export const CustomersListView = () => {
  const { t } = useTranslation()
  return (
    <PageStack>
      <PageHeader>
        <TitleBlock>
          <Typography variant="h1">{t('customers.title')}</Typography>
        </TitleBlock>
      </PageHeader>
      <PageHeader>
        <CustomerSearchField focusOnMount />
      </PageHeader>
    </PageStack>
  )
}
