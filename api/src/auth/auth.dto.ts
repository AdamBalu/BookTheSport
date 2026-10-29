/** An OAuth 2 token endpoint response (RFC 6749 §5.1). */
export class TokenDto {
  access_token: string
  scope?: string
  expires_in: number
  token_type: string
}
