import { useTranslation } from 'react-i18next'
import { Link, Outlet } from 'react-router'
import MenuIcon from '@mui/icons-material/Menu'
import { AppBar, Box, IconButton, List, ListItemButton, Stack, Toolbar, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useCentre } from 'src/centre/useCentre'
import { useUiStore } from 'src/common/ui.store'

import { HOME_ROUTE } from './routes'

const Main = styled('main')(({ theme }) => ({ flexGrow: 1, padding: theme.spacing(2) }))

export const AppLayout = () => {
  const { t } = useTranslation()
  const centre = useCentre()
  const sidebarOpen = useUiStore((s) => s.sidebarOpen)
  const toggleSidebar = useUiStore((s) => s.toggleSidebar)
  return (
    <>
      <AppBar position="static">
        <Toolbar>
          <IconButton
            color="inherit"
            edge="start"
            aria-label={t('common.action.toggleNavigation')}
            onClick={toggleSidebar}
          >
            <MenuIcon />
          </IconButton>
          <Typography component="h1" variant="h2">
            {centre.name}
          </Typography>
        </Toolbar>
      </AppBar>
      <Stack direction="row">
        {sidebarOpen && (
          <Box component="nav" aria-label={t('app.nav.label')}>
            <List>
              <ListItemButton component={Link} to={HOME_ROUTE}>
                {t('app.nav.home')}
              </ListItemButton>
            </List>
          </Box>
        )}
        <Main>
          <Outlet />
        </Main>
      </Stack>
    </>
  )
}
