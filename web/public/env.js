// public/env.js — local dev values; replaced per environment at deploy
/* global window -- a classic browser script (loaded by index.html before the bundle), not a module */
window.__ENV__ = {
  API_URL: '/api',
  OIDC_AUTHORITY: 'http://localhost:8180/realms/bookthesport',
  OIDC_CLIENT_ID: 'bookthesport-web',
  PLATFORM_HOST: 'platform.localhost',
}
