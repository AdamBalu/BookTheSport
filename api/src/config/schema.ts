import Joi from 'joi'

export const ConfigSchema = Joi.object({
  PORT: Joi.number().default(8080),
  HOSTNAME: Joi.string().default('0.0.0.0'),
  ENV: Joi.string().default('development'),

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
  LOG_BODY_ENABLED: Joi.boolean().default(false),

  DATABASE_URL: Joi.string().required(),
  // Optional patterns add theirs when adopted: SECONDARY_DATABASE_URL (SECONDARY client),
  // X_BACKEND_SECRET (external-api profile), HTTP_TIMEOUT + HTTP_MAX_REDIRECTS (outbound HTTP).
  // + one URL/token/credential block per external service, all required()
})
