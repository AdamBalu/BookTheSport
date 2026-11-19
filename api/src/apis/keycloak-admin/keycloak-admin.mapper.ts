import { Injectable } from '@nestjs/common'

import {
  KeycloakClientRepresentation,
  KeycloakTrialUserRepresentation,
  KeycloakUser,
  KeycloakUserRepresentation,
  NewKeycloakUser,
  NewTrialKeycloakUser,
} from './keycloak-admin.dto'

/** Keycloak answers '' or omits a name it does not have. */
const nonEmpty = (value: string | undefined): string | null => (value === undefined || value === '' ? null : value)

/** Keycloak keeps a client's post-logout redirect URIs in one attribute, `##`-separated. */
const POST_LOGOUT_REDIRECT_URIS = 'post.logout.redirect.uris'
const URI_SEPARATOR = '##'
/** The attribute value "the same as the redirect URIs". */
const SAME_AS_REDIRECTS = '+'

@Injectable()
export class KeycloakAdminMapper {
  mapKeycloakUserFromRepresentation(user: KeycloakUserRepresentation): KeycloakUser {
    return {
      id: user.id,
      email: (user.email ?? '').trim().toLowerCase(),
      emailVerified: user.emailVerified === true,
      // Keycloak always sends it; a representation without it counts as disabled (fail closed).
      enabled: user.enabled === true,
      firstName: nonEmpty(user.firstName),
      lastName: nonEmpty(user.lastName),
    }
  }

  /** Enabled, e-mail not verified until the invitee completes VERIFY_EMAIL, username = the e-mail (email-as-username realm). */
  createKeycloakUserRepresentation(user: NewKeycloakUser): Omit<KeycloakUserRepresentation, 'id'> {
    return {
      username: user.email,
      email: user.email,
      emailVerified: false,
      ...(user.firstName === null ? {} : { firstName: user.firstName }),
      ...(user.lastName === null ? {} : { lastName: user.lastName }),
      enabled: true,
    }
  }

  /**
   * Trial design §3.1: verified (so `verifyEmail` asks nothing), a non-temporary password, no required action and no
   * realm role: without `staff`, Keycloak never asks this account for a second factor. Disabled: it cannot sign in
   * anywhere until provisioning has confined it to its trial and enables it (§1.3 step 7).
   */
  createTrialKeycloakUserRepresentation(user: NewTrialKeycloakUser): KeycloakTrialUserRepresentation {
    return {
      username: user.email,
      email: user.email,
      emailVerified: true,
      enabled: false,
      requiredActions: [],
      firstName: user.firstName,
      lastName: user.lastName,
      attributes: { locale: [user.locale] },
      credentials: [{ type: 'password', value: user.password, temporary: false }],
    }
  }

  /**
   * The client with `uris` added to its redirect and post-logout redirect URIs, every other field as read; null when
   * nothing is missing. Only ever adds: a URI the realm has is never removed or reordered.
   */
  mergeWebClientRedirectUris(
    client: KeycloakClientRepresentation,
    uris: string[],
  ): KeycloakClientRepresentation | null {
    const redirectUris = client.redirectUris ?? []
    const attributes = client.attributes ?? {}
    const logoutValue = attributes[POST_LOGOUT_REDIRECT_URIS] ?? ''
    const logoutUris = logoutValue === '' ? [] : logoutValue.split(URI_SEPARATOR)
    const missingRedirects = uris.filter((uri) => !redirectUris.includes(uri))
    const missingLogouts = logoutValue === SAME_AS_REDIRECTS ? [] : uris.filter((uri) => !logoutUris.includes(uri))
    if (missingRedirects.length === 0 && missingLogouts.length === 0) return null
    return {
      ...client,
      redirectUris: [...redirectUris, ...missingRedirects],
      attributes:
        missingLogouts.length === 0
          ? attributes
          : { ...attributes, [POST_LOGOUT_REDIRECT_URIS]: [...logoutUris, ...missingLogouts].join(URI_SEPARATOR) },
    }
  }

  /**
   * Trial design §4.3: the client without `uris` in its redirect and post-logout redirect URIs, or null when none is
   * there. A post-logout list of `+` (same as the redirects) stays as it is.
   */
  withoutWebClientRedirectUris(
    client: KeycloakClientRepresentation,
    uris: string[],
  ): KeycloakClientRepresentation | null {
    const redirectUris = client.redirectUris ?? []
    const attributes = client.attributes ?? {}
    const logoutValue = attributes[POST_LOGOUT_REDIRECT_URIS] ?? ''
    const logoutUris = logoutValue === '' || logoutValue === SAME_AS_REDIRECTS ? [] : logoutValue.split(URI_SEPARATOR)
    const keptRedirects = redirectUris.filter((uri) => !uris.includes(uri))
    const keptLogouts = logoutUris.filter((uri) => !uris.includes(uri))
    if (keptRedirects.length === redirectUris.length && keptLogouts.length === logoutUris.length) return null
    return {
      ...client,
      redirectUris: keptRedirects,
      attributes:
        keptLogouts.length === logoutUris.length
          ? attributes
          : { ...attributes, [POST_LOGOUT_REDIRECT_URIS]: keptLogouts.join(URI_SEPARATOR) },
    }
  }
}
