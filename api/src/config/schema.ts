import Joi from 'joi'

export const ConfigSchema = Joi.object({
  PORT: Joi.number().default(8080),
  // ADR-0013: HOST, not HOSTNAME — shells export HOSTNAME and it would override .env.
  HOST: Joi.string().default('0.0.0.0'),
  ENV: Joi.string().default('development'),

  // ADR-0009: the centre is resolved from the request address.
  CENTRE_BASE_DOMAINS: Joi.string()
    .lowercase()
    .pattern(/^[a-z0-9.-]+(,[a-z0-9.-]+)*$/)
    .required(),
  CENTRE_PATH_PREFIX_ENABLED: Joi.boolean()
    .default(false)
    .when('ENV', { is: 'production', then: Joi.valid(false) }),
  TRUST_PROXY: Joi.boolean().default(false),

  // ADR-0012: per-centre rate limits (XC-5).
  RATE_LIMIT_CLIENT_PER_MINUTE: Joi.number().integer().positive().default(600),
  RATE_LIMIT_CENTRE_PER_MINUTE: Joi.number().integer().positive().default(6000),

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
  // Optional patterns add theirs when adopted: SECONDARY_DATABASE_URL (SECONDARY client),
  // X_BACKEND_SECRET (external-api profile), HTTP_TIMEOUT + HTTP_MAX_REDIRECTS (outbound HTTP).
  // + one URL/token/credential block per external service, all required()
})
