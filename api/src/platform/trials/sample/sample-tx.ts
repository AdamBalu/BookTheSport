import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../../../prisma/prisma.client'

/** The transaction a sample writer runs in: the trial's `TenantDb.run`, or the seed's owner transaction. */
export type SampleTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']
