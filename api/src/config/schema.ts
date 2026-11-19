import Joi from 'joi'
import { isIPv4 } from 'node:net'

import { cidrListHasLoopback, isCidrList } from '../utils/cidr.utils'
import { paymentKeyEntries } from '../utils/key-list.utils'

const DOMAIN_LABEL = '[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
const DOMAIN_NAME = String.raw`${DOMAIN_LABEL}(\.${DOMAIN_LABEL})*`
/** A comma list of lower-case domain names, checked label by label. */
const DOMAIN_NAME_LIST = new RegExp(`^${DOMAIN_NAME}(,${DOMAIN_NAME})*$`)
/** One lower-case domain name, checked label by label. */
const SINGLE_DOMAIN_NAME = new RegExp(`^${DOMAIN_NAME}$`)

const PROXY_ADDRESS = '(loopback|linklocal|uniquelocal|[0-9a-fA-F:.]+(/[0-9]{1,3})?)'
/** Express `trust proxy` addresses: IPs, CIDRs or the named subnets, comma separated. Never a bare `true`. */
const PROXY_ADDRESS_LIST = new RegExp(String.raw`^${PROXY_ADDRESS}(\s*,\s*${PROXY_ADDRESS})*$`)

/** POSIX `/…` or a Windows drive path `C:\…` / `C:/…`. */
const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/])/

/** Dev and test (gitignored `.data/`); the seed writes its images there too. */
export const DEFAULT_DOCUMENT_STORE_DIR = './.data/documents'

/** Dev and test (gitignored `.data/`): the encrypted single-centre snapshots (ADR-0034 draft). */
const DEFAULT_SNAPSHOT_STORE_DIR = './.data/snapshots'
/** Dev and test (gitignored `.data/`): the import tool's encrypted source files (data-migration design §12). */
const DEFAULT_IMPORT_STORE_DIR = './.data/import'
/** Standard base64 of exactly 32 bytes (44 characters, one `=` of padding): an AES-256 key. */
const BASE64_KEY_32_BYTES = /^[A-Za-z0-9+/]{43}=$/
/** .example.env's placeholder key (base64 of `DEV-ONLY-PLACEHOLDER-NOT-SECRET!`): never in stage or production. */
const DEV_SNAPSHOT_ENCRYPTION_KEY = 'REVWLU9OTFktUExBQ0VIT0xERVItTk9ULVNFQ1JFVCE='
/** test/config/.env.test's throwaway key (base64 of `test-only-snapshot-key-throwaway`): never in stage or production. */
const TEST_SNAPSHOT_ENCRYPTION_KEY = 'dGVzdC1vbmx5LXNuYXBzaG90LWtleS10aHJvd2F3YXk='
const DEFAULT_DATA_JOB_STEP_TIMEOUT_MS = 15 * 60_000
/** A PostgreSQL duration such as `10min`. */
const POSTGRES_DURATION = /^[1-9][0-9]*(ms|s|min|h)$/
/** A short label naming the key in each archive's header, so a rotated key is recognised, never guessed. */
const KEY_ID = /^[A-Za-z0-9._-]{1,64}$/

/** OSM's standard tiles (ADR-0029 draft); production volume may need a commercial template (open question). */
const DEFAULT_MAP_TILE_URL_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
const DEV_MAP_TILE_USER_AGENT = 'BookTheSport-dev/0.1 (development; low volume)'
/** http(s), with the `{z}`, `{x}` and `{y}` placeholders. */
const HTTPS_URL = /^https:\/\//
const MAP_TILE_URL_TEMPLATE = /^https?:\/\/(?=\S*\{z\})(?=\S*\{x\})(?=\S*\{y\})\S+$/

/** keycloak/realm-export.json's dev secret of `bookthesport-api-admin`. */
const DEV_ADMIN_CLIENT_SECRET = 'bookthesport-api-admin-dev-secret'

/** The only gateway stage and production talk to (payments design §2.8). */
const OFFICIAL_COMGATE_API_URL = 'https://payments.comgate.cz/v2.0'
/** Any http(s) host serving the same `/v2.0/…` paths: the local simulator in dev and test. */
const COMGATE_API_URL = /^https?:\/\/[^\s/]+\/v2\.0$/
/** payments.comgate.cz/ips-v4, read 2026-10-31. The daily check logs when it changes (payments design §5.2). */
const PUBLISHED_COMGATE_NOTIFY_IPS = '89.185.236.55/32,93.185.101.155/32'

/** .example.env's placeholder keyring entry (base64 of `DEV-ONLY-PAYMENT-KEY-NOT-SECRET!`): never in stage or production. */
const DEV_PAYMENT_SECRET_KEY = 'REVWLU9OTFktUEFZTUVOVC1LRVktTk9ULVNFQ1JFVCE='
const DEV_PAYMENT_SECRET_KEY_ID = 'dev-placeholder'
/** test/config/.env.test's throwaway keys (base64 of `test-only-payment-key-throwaway!`, `test-old-payment-key-throwaway!!`). */
const TEST_PAYMENT_SECRET_KEYS = [
  'dGVzdC1vbmx5LXBheW1lbnQta2V5LXRocm93YXdheSE=',
  'dGVzdC1vbGQtcGF5bWVudC1rZXktdGhyb3dhd2F5ISE=',
]
const DEV_PAYMENT_EGRESS_IPS = '127.0.0.1'

/** .example.env's placeholder key (base64 of `DEV-ONLY-TOMBSTONE-KEY-NOTSECRET`): never in stage or production. */
const DEV_IMPORT_TOMBSTONE_KEY = 'REVWLU9OTFktVE9NQlNUT05FLUtFWS1OT1RTRUNSRVQ='
/** test/config/.env.test's throwaway key (base64 of `test-only-tombstone-key-throwawa`): never in stage or production. */
const TEST_IMPORT_TOMBSTONE_KEY = 'dGVzdC1vbmx5LXRvbWJzdG9uZS1rZXktdGhyb3dhd2E='

/** .example.env's placeholder pepper (base64 of `DEV-ONLY-VOUCHER-PEPPER-NOTSECRE`): never in stage or production. */
export const DEV_VOUCHER_CODE_PEPPER = 'REVWLU9OTFktVk9VQ0hFUi1QRVBQRVItTk9UU0VDUkU='
/** test/config/.env.test's throwaway pepper (base64 of `test-only-voucher-pepper-throwaw`): never in stage or production. */
const TEST_VOUCHER_CODE_PEPPER = 'dGVzdC1vbmx5LXZvdWNoZXItcGVwcGVyLXRocm93YXc='

/** .example.env's placeholder key (base64 of `DEV-ONLY-TRIAL-CLIENT-KEY-NOTSEC`): never in stage or production. */
const DEV_TRIAL_CLIENT_HASH_KEY = 'REVWLU9OTFktVFJJQUwtQ0xJRU5ULUtFWS1OT1RTRUM='
/** test/config/.env.test's throwaway key (base64 of `test-only-trial-client-throwaway`): never in stage or production. */
const TEST_TRIAL_CLIENT_HASH_KEY = 'dGVzdC1vbmx5LXRyaWFsLWNsaWVudC10aHJvd2F3YXk='
/** The only Turnstile verifier stage and production talk to (trial design §2.5). */
const OFFICIAL_TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
/**
 * Cloudflare's published testing secrets (always pass, always fail, token already spent): dev only. Their answers name
 * `example.com` and no action, so the verifier skips the hostname and action checks for them (`TurnstileService`).
 */
export const TURNSTILE_TESTING_SECRETS: readonly string[] = [
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
]
/** A comma list of web origins (scheme://host[:port], no path); `https` only when deployed. */
const ORIGIN = String.raw`https?://[a-z0-9.-]+(:[0-9]{1,5})?`
const ORIGIN_LIST = new RegExp(`^${ORIGIN}(,${ORIGIN})*$`)
const HTTPS_ORIGIN = String.raw`https://[a-z0-9.-]+(:[0-9]{1,5})?`
const HTTPS_ORIGIN_LIST = new RegExp(`^${HTTPS_ORIGIN}(,${HTTPS_ORIGIN})*$`)

/** `keyRef:base64`, comma separated, each key 32 bytes, each keyRef once. */
const isPaymentKeyList = (list: string): boolean => {
  const entries = paymentKeyEntries(list)
  return (
    new Set(entries.map(([keyRef]) => keyRef)).size === entries.length &&
    entries.every(([keyRef, key]) => KEY_ID.test(keyRef) && BASE64_KEY_32_BYTES.test(key))
  )
}

const holdsPlaceholderPaymentKey = (list: string): boolean =>
  paymentKeyEntries(list).some(([, key]) => [DEV_PAYMENT_SECRET_KEY, ...TEST_PAYMENT_SECRET_KEYS].includes(key))

/** Dev and test fall back to the local mail catcher; stage and production must name theirs. */
const requiredWhenDeployed = (schema: Joi.Schema, devDefault: string | number) =>
  schema.when('ENV', {
    is: Joi.valid('stage', 'production'),
    then: Joi.required(),
    otherwise: Joi.optional().default(devDefault),
  })

/** A file store's directory: stage and production name an absolute one, dev and test default under `.data/`. */
const storeDirectory = (devDefault: string) =>
  Joi.string()
    .trim()
    .min(1)
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.string().trim().pattern(ABSOLUTE_PATH, 'absolute path').required(),
      otherwise: Joi.optional().default(devDefault),
    })

export const ConfigSchema = Joi.object({
  PORT: Joi.number().default(8080),
  // ADR-0013: HOST, not HOSTNAME — shells export HOSTNAME and it would override .env.
  HOST: Joi.string().default('0.0.0.0'),
  ENV: Joi.string().valid('development', 'test', 'local', 'stage', 'production').default('development'),

  // ADR-0009: the centre is resolved from the request address.
  CENTRE_BASE_DOMAINS: Joi.string().lowercase().pattern(DOMAIN_NAME_LIST).required(),
  // Dev and test only (ADR-0009): any other ENV, stage included, must leave it false.
  CENTRE_PATH_PREFIX_ENABLED: Joi.boolean()
    .default(false)
    .when('ENV', { not: Joi.valid('development', 'test', 'local'), then: Joi.valid(false) }),
  // A hop count (the ingress in front of the api) or the proxy addresses; 0 trusts no X-Forwarded-* header.
  // The ingress must overwrite X-Forwarded-Host / X-Forwarded-For, never append to client-supplied values.
  // Required in stage and production: those always run behind an ingress, and its trust must be stated.
  TRUST_PROXY: Joi.alternatives()
    .try(Joi.number().integer().min(0), Joi.string().pattern(PROXY_ADDRESS_LIST))
    .when('ENV', { is: Joi.valid('stage', 'production'), then: Joi.required(), otherwise: Joi.optional().default(0) }),

  // ADR-0012: per-centre rate limits (XC-5).
  RATE_LIMIT_CLIENT_PER_MINUTE: Joi.number().integer().positive().default(600),
  RATE_LIMIT_CENTRE_PER_MINUTE: Joi.number().integer().positive().default(6000),
  // Addresses that resolve to no centre, per client IP (keeps Host-header probing off the database).
  RATE_LIMIT_MISS_PER_MINUTE: Joi.number().integer().positive().default(60),
  // Platform routes (no centre), per client IP.
  RATE_LIMIT_PLATFORM_PER_MINUTE: Joi.number().integer().positive().default(120),
  // Trial design §2.5: `POST /trials` alone, per client IP.
  RATE_LIMIT_TRIAL_PER_MINUTE: Joi.number().integer().positive().default(5),

  JWT_STRATEGY: Joi.string().valid('JWKS', 'PUBLIC_KEY').default('JWKS'),
  ISSUER: Joi.alternatives().conditional('JWT_STRATEGY', {
    is: 'JWKS',
    then: Joi.string().required(),
    otherwise: Joi.optional(),
  }),
  JWKS_URI: Joi.alternatives().conditional('JWT_STRATEGY', {
    is: 'JWKS',
    then: Joi.string().required(),
    otherwise: Joi.optional(),
  }),
  JWT_PUBLIC_KEY: Joi.alternatives().conditional('JWT_STRATEGY', {
    is: 'PUBLIC_KEY',
    then: Joi.string().required(),
    otherwise: Joi.optional(),
  }),
  AUDIENCE: Joi.string().required(),

  LOG_SENTRY_DSN: Joi.string().required(),
  // NFR-11: request bodies carry personal data, so body logging never runs in stage or production.
  LOG_BODY_ENABLED: Joi.boolean()
    .default(false)
    .when('ENV', { is: Joi.valid('production', 'stage'), then: Joi.valid(false) }),

  DATABASE_URL: Joi.string().required(),
  // ADR-0031 draft: the platform module's own login (bts_platform, BYPASSRLS), used only through PlatformDb.run.
  PLATFORM_DATABASE_URL: Joi.string().required(),
  // ADR-0030 draft: platform routes answer 404 on every other host (compared with the request's hostname).
  PLATFORM_HOST: Joi.string().lowercase().pattern(SINGLE_DOMAIN_NAME).required(),
  // Optional patterns add theirs when adopted: SECONDARY_DATABASE_URL (SECONDARY client),
  // X_BACKEND_SECRET (external-api profile).
  // Outbound HTTP (src/apis/): per-request timeout in ms; redirects are never followed by default.
  HTTP_TIMEOUT: Joi.number().integer().positive().default(5_000),
  HTTP_MAX_REDIRECTS: Joi.number().integer().min(0).default(0),

  // Keycloak admin REST API (ADR-0017 draft): staff invitations through the service-account client.
  KEYCLOAK_BASE_URL: Joi.string().uri().required(),
  KEYCLOAK_REALM: Joi.string().required(),
  KEYCLOAK_ADMIN_CLIENT_ID: Joi.string().required(),
  // The dev placeholder of keycloak/realm-export.json never reaches stage or production.
  KEYCLOAK_ADMIN_CLIENT_SECRET: Joi.string()
    .required()
    .when('ENV', { is: Joi.valid('stage', 'production'), then: Joi.invalid(DEV_ADMIN_CLIENT_SECRET) }),
  // The client the invitation e-mail's link signs in to.
  KEYCLOAK_WEB_CLIENT_ID: Joi.string().required(),
  INVITATION_LIFESPAN_HOURS: Joi.number().integer().positive().default(72),
  // The Keycloak pages' origin (scheme://host[:port], no path): the one origin GET /centre-context answers with CORS
  // (design §6, ADR-0027 draft). Stage and production must name theirs.
  KEYCLOAK_PUBLIC_ORIGIN: Joi.string()
    .pattern(/^https?:\/\/[a-z0-9.-]+(:[0-9]{1,5})?$/)
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required(),
      otherwise: Joi.optional().default('http://localhost:8180'),
    }),
  // The centres' public web origin is <scheme>://<centre host>[:<port>]: links in e-mails (setup invitations) are built
  // from the resolved centre and these, never from request headers. No port = the scheme's default.
  PUBLIC_WEB_SCHEME: Joi.string().valid('http', 'https').default('https'),
  PUBLIC_WEB_PORT: Joi.number().integer().min(1).max(65_535).optional(),
  // ADR-0025 draft: the filesystem driver of the document store keeps the files under this directory. Stage and
  // production must name an absolute one (the image's volume, api/Dockerfile), never a path relative to the working
  // directory; the object-storage driver comes with hosting (XC-18).
  DOCUMENT_STORE_DIR: storeDirectory(DEFAULT_DOCUMENT_STORE_DIR),
  // ADR-0034 draft: single-centre snapshots (XC-6). The filesystem driver keeps archive + manifest per snapshot here,
  // outside the document store; stage and production name an absolute path (object storage comes with hosting).
  SNAPSHOT_STORE_DIR: storeDirectory(DEFAULT_SNAPSHOT_STORE_DIR),
  // AES-256-GCM key of the archives (base64 of 32 bytes), from the secret store; its id is written into each header.
  SNAPSHOT_ENCRYPTION_KEY: Joi.string()
    .pattern(BASE64_KEY_32_BYTES, 'base64 of 32 bytes')
    .required()
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.invalid(DEV_SNAPSHOT_ENCRYPTION_KEY, TEST_SNAPSHOT_ENCRYPTION_KEY),
    }),
  SNAPSHOT_ENCRYPTION_KEY_ID: Joi.string().pattern(KEY_ID, 'key id').required(),
  // Ready snapshots older than this are deleted when the next data job starts.
  SNAPSHOT_RETENTION_DAYS: Joi.number().integer().positive().default(30),
  // Trial design §6 S1: the bytes one self-service trial centre may store as documents (its uploads and receipts).
  TRIAL_DOCUMENT_QUOTA_MB: Joi.number().integer().positive().default(20),
  // Trial design §4.2: days a suspended (expired) trial is kept before its purge, so a late "keep it" can still convert it.
  TRIAL_PURGE_GRACE_DAYS: Joi.number().integer().min(0).default(3),
  // A data job's long step (one export, one restore's pass 2). Raise them for a centre of millions of rows. The statement
  // timeout goes into SET LOCAL, so only a duration is accepted.
  DATA_JOB_STEP_TIMEOUT_MS: Joi.number().integer().positive().default(DEFAULT_DATA_JOB_STEP_TIMEOUT_MS),
  DATA_JOB_STATEMENT_TIMEOUT: Joi.string().pattern(POSTGRES_DURATION, 'duration').default('10min'),
  // ADR-0029 draft: the static map image of a centre's public page is rendered from these tiles when its location is
  // saved; viewers never contact the tile server. The OSM tile policy requires an identifying User-Agent.
  // Stage and production fetch tiles over https only.
  MAP_TILE_URL_TEMPLATE: Joi.string()
    .pattern(MAP_TILE_URL_TEMPLATE)
    .default(DEFAULT_MAP_TILE_URL_TEMPLATE)
    .when('ENV', { is: Joi.valid('stage', 'production'), then: Joi.string().pattern(HTTPS_URL, 'https URL') }),
  // Stage and production must name theirs, with a contact; dev and test fall back to the project's identity.
  MAP_TILE_USER_AGENT: Joi.string()
    .trim()
    .min(1)
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required(),
      otherwise: Joi.optional().default(DEV_MAP_TILE_USER_AGENT),
    }),
  // Per tile: a slow tile server never blocks saving the details for long (the map then stays as it was).
  MAP_TILE_TIMEOUT_MS: Joi.number().integer().positive().default(3_000),

  // Notifications design §4: plain SMTP behind a port. The defaults are Mailpit, so an existing dev .env keeps booting.
  SMTP_HOST: requiredWhenDeployed(Joi.string().trim().min(1), 'localhost'),
  SMTP_PORT: requiredWhenDeployed(Joi.number().port(), 1025),
  SMTP_SECURE: Joi.boolean().default(false),
  // From the secret store (XC-18); an empty value in .env means none.
  SMTP_USER: Joi.string().empty(''),
  SMTP_PASSWORD: Joi.string().empty(''),
  // The platform's one sending address; the centre's name is its display name (design §2.5).
  MAIL_FROM_ADDRESS: requiredWhenDeployed(Joi.string().email({ tlds: false }), 'no-reply@bookthesport.test'),

  // Payments design §2.9: the one difference between the simulator and the real gateway, on the adapter's side.
  COMGATE_API_URL: Joi.string()
    .pattern(COMGATE_API_URL, 'http(s) URL ending in /v2.0')
    .default(OFFICIAL_COMGATE_API_URL)
    .when('ENV', { is: Joi.valid('stage', 'production'), then: Joi.valid(OFFICIAL_COMGATE_API_URL) }),
  // Where a notification may come from (CIDR list). Loopback is the local simulator's, and never allowed when deployed.
  COMGATE_NOTIFY_IPS: Joi.string()
    .custom((value: string, helpers) => (isCidrList(value) ? value : helpers.error('any.invalid')))
    .default(PUBLISHED_COMGATE_NOTIFY_IPS)
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.string().custom((value: string, helpers) =>
        cidrListHasLoopback(value) ? helpers.error('any.invalid') : value,
      ),
    }),

  // Payments design §2.10: the keyring of the merchants' secrets (`keyRef:base64` list, from the secret store) and the
  // keyRef new secrets are sealed with. An old entry stays until nothing names it. Dev values never leave dev.
  PAYMENT_SECRET_KEYS: Joi.string()
    .custom((value: string, helpers) => (isPaymentKeyList(value) ? value : helpers.error('any.invalid')))
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.string()
        .required()
        .custom((value: string, helpers) => (holdsPlaceholderPaymentKey(value) ? helpers.error('any.invalid') : value)),
      otherwise: Joi.optional().default(`${DEV_PAYMENT_SECRET_KEY_ID}:${DEV_PAYMENT_SECRET_KEY}`),
    }),
  PAYMENT_SECRET_KEY_ID: requiredWhenDeployed(Joi.string().pattern(KEY_ID, 'key id'), DEV_PAYMENT_SECRET_KEY_ID),
  // Our servers' fixed IPv4 egress, shown read-only for the merchant's whitelist; Comgate has no IPv6 (§13.6).
  PAYMENT_EGRESS_IPS: requiredWhenDeployed(
    Joi.string().custom((value: string, helpers) =>
      value.split(',').every((ip) => isIPv4(ip)) ? value : helpers.error('any.invalid'),
    ),
    DEV_PAYMENT_EGRESS_IPS,
  ),
  // XC-23: turned on as the deployment step after the security review, so real money cannot start by accident.
  PAYMENTS_LIVE_ALLOWED: Joi.boolean().default(false),
  // Data migration design §12: the encrypted source files, kept apart from documents and snapshots.
  IMPORT_STORE_DIR: storeDirectory(DEFAULT_IMPORT_STORE_DIR),
  // Data migration design §10.3: the HMAC key of the erased people's tombstones (base64 of 32 bytes), from the secret
  // store. Changing it makes every tombstone miss. Dev values never leave dev.
  IMPORT_TOMBSTONE_KEY: Joi.string()
    .pattern(BASE64_KEY_32_BYTES, 'base64 of 32 bytes')
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required().invalid(DEV_IMPORT_TOMBSTONE_KEY, TEST_IMPORT_TOMBSTONE_KEY),
      otherwise: Joi.optional().default(DEV_IMPORT_TOMBSTONE_KEY),
    }),
  // Review 2, finding 3: the HMAC key of every voucher code hash (base64 of 32 bytes), one per deployment, from the secret
  // store. Changing it makes every code hashed with it miss, so it is set once. Dev values never leave dev.
  VOUCHER_CODE_PEPPER: Joi.string()
    .pattern(BASE64_KEY_32_BYTES, 'base64 of 32 bytes')
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required().invalid(DEV_VOUCHER_CODE_PEPPER, TEST_VOUCHER_CODE_PEPPER),
      otherwise: Joi.optional().default(DEV_VOUCHER_CODE_PEPPER),
    }),

  // Trial design §2, §10 (PLT-5): the anonymous self-service trial. Off unless switched on (the kill switch).
  TRIAL_SIGNUP_ENABLED: Joi.boolean().default(false),
  // The site origins `/trials` answers with CORS; https only when deployed. Empty = none.
  TRIAL_SIGNUP_ORIGINS: Joi.string()
    .lowercase()
    .allow('')
    .pattern(ORIGIN_LIST, 'origin list')
    .default('')
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.string().allow('').pattern(HTTPS_ORIGIN_LIST, 'https origin list'),
    }),
  // The site's hosts a Turnstile answer must name (its `hostname`).
  TRIAL_SIGNUP_SITE_HOSTS: requiredWhenDeployed(Joi.string().lowercase().pattern(DOMAIN_NAME_LIST), 'localhost'),
  // HMAC key of the per-client cap (base64 of 32 bytes), from the secret store: the client IP itself is never stored.
  TRIAL_CLIENT_HASH_KEY: Joi.string()
    .pattern(BASE64_KEY_32_BYTES, 'base64 of 32 bytes')
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required().invalid(DEV_TRIAL_CLIENT_HASH_KEY, TEST_TRIAL_CLIENT_HASH_KEY),
      otherwise: Joi.optional().default(DEV_TRIAL_CLIENT_HASH_KEY),
    }),
  // The trial accounts' e-mail domain (username = `<token>@<it>`); ops publishes a null MX for it (RFC 7505).
  TRIAL_ACCOUNT_EMAIL_DOMAIN: Joi.string().lowercase().pattern(SINGLE_DOMAIN_NAME).default('trial.bookthesport.com'),
  TRIAL_LIFETIME_DAYS: Joi.number().integer().positive().default(14),
  // Provisioning jobs per api replica at once: the queue orders the rest.
  TRIAL_PROVISION_CONCURRENCY: Joi.number().integer().min(1).max(16).default(2),
  TRIAL_MAX_PER_CLIENT_DAY: Joi.number().integer().positive().default(3),
  TRIAL_MAX_PER_HOUR: Joi.number().integer().positive().default(60),
  TRIAL_MAX_ACTIVE: Joi.number().integer().positive().default(300),
  // Cloudflare Turnstile (trial design §2.5): the widget's secret, from the secret store. The testing secrets stay in dev.
  TURNSTILE_SECRET_KEY: Joi.string()
    .trim()
    .min(1)
    .when('ENV', {
      is: Joi.valid('stage', 'production'),
      then: Joi.required().invalid(...TURNSTILE_TESTING_SECRETS),
      otherwise: Joi.optional().default(TURNSTILE_TESTING_SECRETS[0]),
    }),
  TURNSTILE_VERIFY_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .default(OFFICIAL_TURNSTILE_VERIFY_URL)
    .when('ENV', { is: Joi.valid('stage', 'production'), then: Joi.valid(OFFICIAL_TURNSTILE_VERIFY_URL) }),
})
