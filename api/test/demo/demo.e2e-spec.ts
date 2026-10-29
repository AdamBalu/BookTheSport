// agent-stack:sample-module (deletable) — delete together with src/demo/ (see src/demo/demo.module.ts).
import { INestApplication } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import request from 'supertest'

import { Role } from '../../src/auth/authorization/role.enum'
import { DEMO_TAG, ITEMS_TAG } from '../../src/demo/demo.controller'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { prepareUrl } from '../../src/utils/controller.utils'
import { createTestApp } from '../create-app'
import { getAuthHeader } from '../utils/auth.utils'
import { centreUrl, seedTestCentres } from '../utils/centre.utils'
import { expectRoleProtected } from '../utils/security.utils'

const ITEMS_PATH = `/${prepareUrl(DEMO_TAG, ITEMS_TAG)}`
const ITEMS_URL = centreUrl('jih', ITEMS_PATH)
const ADMIN = getAuthHeader(new JwtService(), Role.ProductsAdmin)

describe('DemoController', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
    await seedTestCentres(app)
  })

  afterAll(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const create = (name: string) => api().post(ITEMS_URL).set(ADMIN).send({ name })

  describe('security', () => {
    it.each([
      ['get', ITEMS_URL],
      ['post', ITEMS_URL],
      ['get', `${ITEMS_URL}/1`],
      ['delete', `${ITEMS_URL}/1`],
    ] as const)('[%s] %s is role-protected', async (method, url) => {
      await expectRoleProtected(app, method, url, Role.User)
    })

    it('answers 404 CENTRE_NOT_FOUND for an unknown centre before authentication (no 401)', async () => {
      const res = await api().get(centreUrl('nope', ITEMS_PATH))
      expect(res.status).toBe(404)
      expect(res.body).toEqual({
        statusCode: 404,
        code: 'CENTRE_NOT_FOUND',
        message: 'No centre is served at this address.',
      })
    })

    it('answers the error envelope for 401 and 403', async () => {
      const unauthorized = await api().get(ITEMS_URL)
      expect(unauthorized.body).toEqual({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Unauthorized' })
      const forbidden = await api().get(ITEMS_URL).set(getAuthHeader(new JwtService(), Role.User))
      expect(forbidden.body).toEqual({ statusCode: 403, code: 'FORBIDDEN', message: 'Forbidden resource' })
    })
  })

  describe('[GET] /c/:slug/demo/items', () => {
    it('returns the empty pagination envelope', async () => {
      const res = await api().get(ITEMS_URL).set(ADMIN)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 })
    })
  })

  describe('[POST] /c/:slug/demo/items', () => {
    it('creates an item and lists it', async () => {
      const post = await create('Widget')
      expect(post.status).toBe(201)
      expect(post.body).toEqual({
        id: expect.any(Number),
        name: 'Widget',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      })

      const res = await api().get(ITEMS_URL).set(ADMIN)
      expect(res.body).toEqual({ data: [post.body], pageSize: 100, pageNumber: 0, pageCount: 1, total: 1 })
    })

    it('rejects an empty body', async () => {
      const res = await api().post(ITEMS_URL).set(ADMIN).send({})
      expect(res.status).toBe(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: ['name should not be empty', 'name must be a string'],
      })
    })

    it('rejects unknown fields', async () => {
      const res = await api().post(ITEMS_URL).set(ADMIN).send({ name: 'X', hack: true })
      expect(res.status).toBe(400)
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'The request is invalid.',
        details: ['property hack should not exist'],
      })
    })

    it('answers 413 VALIDATION_FAILED to a body over the size limit', async () => {
      const res = await api()
        .post(ITEMS_URL)
        .set(ADMIN)
        .send({ name: 'x'.repeat(200_000) })
      expect(res.status).toBe(413)
      expect(res.body).toEqual({ statusCode: 413, code: 'VALIDATION_FAILED', message: 'request entity too large' })
    })

    it('duplicate active name → 409 (P2002)', async () => {
      await create('Dup').expect(201)
      const res = await create('Dup')
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ statusCode: 409, code: 'CONFLICT', message: 'The record already exists.' })
    })
  })

  describe('[GET] /c/:slug/demo/items/:id', () => {
    it('404 for a missing id (P2025)', async () => {
      const res = await api().get(`${ITEMS_URL}/999999`).set(ADMIN)
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ statusCode: 404, code: 'NOT_FOUND', message: 'The record was not found.' })
    })
  })

  describe('[DELETE] /c/:slug/demo/items/:id', () => {
    it('soft delete hides the row and frees the unique name (partial index)', async () => {
      const created = await create('Phoenix').expect(201)
      const url = `${ITEMS_URL}/${String(created.body.id)}`
      await api().delete(url).set(ADMIN).expect(204)

      // hidden from reads
      await api().get(url).set(ADMIN).expect(404)

      // name reusable because the unique index is partial (WHERE deleted_at IS NULL)
      await create('Phoenix').expect(201)
    })
  })

  it('a transaction rolls back every write when its callback throws', async () => {
    const txHost = app.get<TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>>(TransactionHost)
    const before = await txHost.tx.demoItem.count()

    await expect(
      txHost.withTransaction(async () => {
        await txHost.tx.demoItem.create({ data: { name: 'TxProof-1' } })
        await txHost.tx.demoItem.create({ data: { name: 'TxProof-2' } })
        throw new Error('forced failure — both inserts must roll back')
      }),
    ).rejects.toThrow('forced failure')

    expect(await txHost.tx.demoItem.count()).toBe(before)
  })
})
