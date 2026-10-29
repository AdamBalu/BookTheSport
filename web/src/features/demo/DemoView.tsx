import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import AddIcon from '@mui/icons-material/Add'
import {
  Button,
  CircularProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TablePagination,
  TableRow,
  Typography,
} from '@mui/material'
import { styled } from '@mui/material/styles'

import { useDemoGetAll } from 'src/api/endpoints/demo-items/demo-items'
import { Role } from 'src/auth/role.enum'
import { useRoles } from 'src/auth/useRoles'

import { DemoFormDialog } from './DemoFormDialog'

const Header = styled(Stack)({ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' })

// agent-stack:sample-feature (deletable) — demonstrates the conventions. Delete the folder, its route and its i18n keys.
// Replace it with the first real feature rather than deleting it alone (frontend reference §3): it is the only
// consumer of ProtectedRoute, useRoles, ForbiddenView, FullPageSpinner, src/test/render.tsx and several dependencies.
export const DemoView = () => {
  const { t } = useTranslation()
  const canCreate = useRoles().includes(Role.ProductsAdmin)
  const [pageNumber, setPageNumber] = useState(0)
  const [pageSize, setPageSize] = useState(10)
  const [formOpen, setFormOpen] = useState(false)
  const items = useDemoGetAll({ pageSize, pageNumber })

  return (
    <Stack spacing={2}>
      <Header>
        <Typography component="h2" variant="h5">
          {t('demo.list.title')}
        </Typography>
        {canCreate && (
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => {
              setFormOpen(true)
            }}
          >
            {t('demo.list.new')}
          </Button>
        )}
      </Header>
      {items.isPending && <CircularProgress aria-label={t('common.loading')} />}
      {items.isError && <Typography role="alert">{t('common.error.unexpected')}</Typography>}
      {items.isSuccess && items.data.total === 0 && <Typography>{t('demo.list.empty')}</Typography>}
      {items.isSuccess && items.data.total > 0 && (
        <>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>{t('demo.list.name')}</TableCell>
                <TableCell>{t('demo.list.createdAt')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.data.data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>{item.name}</TableCell>
                  <TableCell>{format(new Date(item.createdAt), 'yyyy-MM-dd')}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <TablePagination
            component="div"
            count={items.data.total}
            page={items.data.pageNumber}
            rowsPerPage={items.data.pageSize}
            onPageChange={(_, page) => {
              setPageNumber(page)
            }}
            onRowsPerPageChange={(event) => {
              setPageSize(Number(event.target.value))
              setPageNumber(0)
            }}
          />
        </>
      )}
      <DemoFormDialog
        open={formOpen}
        onClose={() => {
          setFormOpen(false)
        }}
      />
    </Stack>
  )
}
