import { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

import { Role } from '../../src/auth/authorization/role.enum'
import { getAuthHeader } from './auth.utils'

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete'

/** The mandatory security triple for a role-protected route: 401 without a token, 401 with a garbage token, 403 with an insufficient role. */
export async function expectRoleProtected(app: INestApplication, method: Method, url: string, insufficientRole: Role) {
  const server = app.getHttpServer()
  await request(server)[method](url).expect(401)
  await request(server)[method](url).set({ Authorization: 'Bearer garbage' }).expect(401)
  await request(server)[method](url).set(getAuthHeader(new JwtService(), insufficientRole)).expect(403)
}
