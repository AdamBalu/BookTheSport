/** Route prefix and Swagger tag of the public trial routes (trial design §2), served on `PLATFORM_HOST` only. */
export const TRIALS_TAG = 'trials'
export const TRIAL_PARAM = 'trialId'
/** `GET /trials/config` (trial design §10): whether the site shows the form. */
export const TRIAL_CONFIG_PATH = 'config'
/** The status poll's secret (trial design §2.3): a header, never the query string. */
export const TRIAL_TOKEN_HEADER = 'x-trial-token'
/** The Turnstile widget's action on the site (trial design §2.5). */
export const TRIAL_CHALLENGE_ACTION = 'trial'
