import { JwtService } from '@nestjs/jwt'

import { RS256 } from '../../src/auth/authentication/strategies/jwt.strategy'
import { Role } from '../../src/auth/authorization/role.enum'

// Test-only keypair generated for this project (openssl genrsa); the public half is JWT_PUBLIC_KEY in test/config/.env.test.
const JWT_PRIVATE_KEY =
  '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAtk/IPk2eKMB+J6FdBc7TMfwar8pyJMMxjCLySFJParumSEKf\nXzFT4pzCorreGnF/ZGSjod23YoegpTem0GOVM9mwKqWPYs+48+pCrQrkwykH7s9J\nxJj3tGX/dEwqhKUThspNHjGhPUHbNsPfj18y1e+bKEOAKLuME021wG8HlF68X5md\njdGtLXH/JfA9GKwv56JuLBu9Lkj/+lXY641k7zEQoeXa67WL0M+b2llIdTg2StyX\nCmv9NQKHNwC9tKqAjgERS75LP5X9Bxx3BSWzPVyg+6NW9A88dNn/DT1BssFIqSth\ni5zQYg41Q1GuXtR4v++uFBHq8Yk3KUlsgv7BzQIDAQABAoIBAAElOa0YiD6ZzQEb\nPK4haUbGXnWNyE9OUaSfgJWvPLP/N1F7Z6xtryj8kqV6lpQkc+gx0Kxe6/zIvNvk\n4F2tTn3rp3VxIlg81Vzk8yPKrnrCanwX3c8IJgBCZss4gkjgj6GYakkfBzQPEp1C\nuEgakUNyVK95UxgOa5ggdBygJfRK7F199+2EohQ5+6MibWjnc7kPkoP66/B6vfgH\nzZ6TK+rrGbmiBOvF+HdWQzRK/O5fFpBTy7IKZkme136Bh9HueUAUeqvF95E5jC2I\n6/B0VtexEsZrZ1UJd7qA2E+HanV+7iExLH8kacZpRKdOHys0DEf7FSUuV1p4F2r2\nP3pcjcECgYEA3BBYM3/wkYu6mILUyu8EkcQ604ayymYeoEcxjYYJ4dg+cea6WZk2\nxREpV/rgV8PcqssR/fgp2IS5iIuZR83Ix/D4enaLLqZIMy8fthZ+0UUxavSi7Mog\nu/BdD1MCJzgs89ChO2tr7Wonk+EodEiTwsCQquvfYXL6t/N/apd/JMECgYEA1BU6\nANVrOn60iEsXYIxJMLRliTRyym42OAzQRFKGeE8MVTib2bzhLDYagRRbHOxpG6Og\n7WsbjAozeT8NGybkt331oChFZYiZ2zN55OogZyhAD1QkKdnaIWjuNUjvGoijLNLB\nXbrnau1N9C8ptZxB9suyPyVoc4pnZddWZuJO5A0CgYBU+wrUeGeSDP91vbAm3b5J\n/BkrbizE9EKHana8TDKswDD9EziLORtpZoMssnjH657fZaQBC0A9mKN9E0uR6unK\nLEgIIpcE4Lmo6l24l19JuQqoXug7wKJ7cQq+zDNcqdjSHpLku0rmV8QI2z4gCZbl\n8i7rkkKlAx3Gw4VEyFQVAQKBgDYiFOQRlYUgwkPnptfl9uiPozsaQBKbfwtfeel2\nhww+YQ9/m4hARdlbFfjMkVUYotuDMJhpNmbQU8Mm7Nl5W/faFtACd3QrIdppkTt0\n50Btbax79Z8ZFCxi9Cp1q1JCfiP6x5B9HISWfcdOIn9QmyW7aIvlqHuVYD8Gb+9i\n5HAhAoGBAJ9oVnm6aaytQH+DoZgo/CKLDzSlo0iW47olUOCP9bnMYtmGWR9gXRyO\nNduR4BtIyq38mUEJAjYXYe55hqllsr23NLGP2lYCDzJv9qiqsuKvnUQiSmCsNlyW\nupPAr22/DmVAoRfOmMSbzmreNm79OEAtwlbMKz9zfjYX5iOylg1I\n-----END RSA PRIVATE KEY-----'

export function getAuthHeader(jwt: JwtService, role?: Role, email?: string) {
  const payload = {
    sub: '1',
    preferred_username: 'test.user',
    aud: ['test-audience', 'account'], // must include the AUDIENCE value from .env.test
    name: 'Test User',
    email: email ?? 'user@example.com', // the default identity — reuse it across mocks/assertions
    given_name: 'Test',
    family_name: 'User',
    realm_access: { roles: role ? [role] : [Role.TechAdmin] },
    groups: ['test-group'],
    picture: 'image',
  }
  const token = jwt.sign(payload, { secret: JWT_PRIVATE_KEY, algorithm: RS256 })
  return { Authorization: `Bearer ${token}` }
}
