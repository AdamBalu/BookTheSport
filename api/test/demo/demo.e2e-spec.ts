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
import { expectRoleProtected } from '../utils/security.utils'

const ITEMS_URL = `/${prepareUrl(DEMO_TAG, ITEMS_TAG)}`
const ADMIN = getAuthHeader(new JwtService(), Role.ProductsAdmin)

describe('DemoController', () => {
  let app: INestApplication

  beforeAll(async () => {
    app = await createTestApp()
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
  })

  describe('[GET] /demo/items', () => {
    it('returns the empty pagination envelope', async () => {
      const res = await api().get(ITEMS_URL).set(ADMIN)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ data: [], pageSize: 100, pageNumber: 0, pageCount: 0, total: 0 })
    })
  })

  describe('[POST] /demo/items', () => {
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
      expect(res.body.message).toEqual(['name should not be empty', 'name must be a string'])
    })

    it('rejects unknown fields', async () => {
      const res = await api().post(ITEMS_URL).set(ADMIN).send({ name: 'X', hack: true })
      expect(res.status).toBe(400)
      expect(res.body.message).toEqual(['property hack should not exist'])
    })

    it('duplicate active name → 409 (P2002)', async () => {
      await create('Dup').expect(201)
      const res = await create('Dup')
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ statusCode: 409, message: 'Conflict' })
    })
  })

  describe('[GET] /demo/items/:id', () => {
    it('404 for a missing id (P2025)', async () => {
      const res = await api().get(`${ITEMS_URL}/999999`).set(ADMIN)
      expect(res.status).toBe(404)
      expect(res.body).toEqual({ statusCode: 404, message: 'Not Found' })
    })
  })

  describe('[DELETE] /demo/items/:id', () => {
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
