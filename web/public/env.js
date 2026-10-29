// public/env.js — local dev values; replaced per environment at deploy
/* global window -- a classic browser script (loaded by index.html before the bundle), not a module */
window.__ENV__ = {
  API_URL: 'http://localhost:8080',
  OIDC_AUTHORITY: 'http://localhost:8180/realms/bookthesport',
  OIDC_CLIENT_ID: 'bookthesport-web',
}
