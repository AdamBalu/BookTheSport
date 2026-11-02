import { Controller, HttpStatus, Post, Req, Res } from '@nestjs/common'
import { ApiExcludeEndpoint } from '@nestjs/swagger'
import { Request, Response } from 'express'

import { Public } from '../../auth/authentication/public.decorator'
import { NoBodyLog } from '../../logging/no-body-log.decorator'
import { AvailableWhenSuspended } from '../../tenancy/available-when-suspended.decorator'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { ManualTenantTransaction } from '../../tenancy/manual-tenant-transaction.decorator'
import { Needs } from '../../tenancy/needs.decorator'
import { COMGATE_NOTIFY_PATH } from '../config'
import { ComgateNotifyService } from './comgate-notify.service'

/**
 * Comgate's push (XC-9, payments design §5.2). The only `@Public()` money route: the source address and the merchant's
 * secret stand in for a token. The body stays `unknown`, because a DTO would refuse the fields Comgate adds (§13.2), and
 * a suspended centre still receives money it was already owed. No request transaction: the gateway is asked with no
 * connection held. A push is answered by its status alone, so no framework error body is ever sent to it.
 */
@Needs.core()
@Controller(COMGATE_NOTIFY_PATH)
export class ComgateNotifyController {
  constructor(
    private readonly notify: ComgateNotifyService,
    private readonly centres: CentreContextStore,
  ) {}

  @Public()
  @AvailableWhenSuspended()
  @ManualTenantTransaction()
  @NoBodyLog()
  @ApiExcludeEndpoint()
  @Post()
  async receive(@Req() req: Request, @Res() res: Response): Promise<void> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A notification needs a resolved centre (CentreScope required).')
    const status = await this.notify.receive(centre.id, req.ip ?? '', req.body as unknown)
    if (status === HttpStatus.OK) res.status(status).type('text/plain').send('OK')
    else res.status(status).end()
  }
}
