import {
  BadGatewayException,
  Controller,
  Get,
  HttpStatus,
  INestApplication,
  Module,
  ServiceUnavailableException,
} from '@nestjs/common'
import request from 'supertest'

import { Public } from '../../src/auth/authentication/public.decorator'
import { ErrorCodeEnum } from '../../src/common/dto/error.dto'
import { AppException } from '../../src/common/exceptions/app.exception'
import { CustomLogger } from '../../src/logging/logger.service'
import { CentreScope } from '../../src/tenancy/centre-scope.decorator'
import { Needs } from '../../src/tenancy/needs.decorator'
import { createTestApp } from '../create-app'

const PROBE_PATH = '/error-probe'
const SECRET = 'upstream-secret-value'

/** Spec-local: handlers that fail with 5xx HttpExceptions carrying a body that must never reach the client. */
@Public()
@CentreScope('none')
@Needs.core()
@Controller(PROBE_PATH.slice(1))
class ErrorProbeController {
  @Get('bad-gateway')
  badGateway(): never {
    throw new BadGatewayException({ secret: SECRET })
  }

  @Get('unavailable')
  unavailable(): never {
    throw new ServiceUnavailableException({ secret: SECRET })
  }

  @Get('suspended')
  suspended(): never {
    throw new AppException(HttpStatus.SERVICE_UNAVAILABLE, ErrorCodeEnum.CENTRE_SUSPENDED, 'Service unavailable.')
  }
}

@Module({ controllers: [ErrorProbeController] })
class ErrorProbeModule {}

describe('AllExceptionsFilter (5xx)', () => {
  let app: INestApplication
  let logger: CustomLogger

  beforeAll(async () => {
    app = await createTestApp({ imports: [ErrorProbeModule] })
    logger = app.get(CustomLogger)
  })

  afterAll(async () => {
    await app.close()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('answers a 5xx HttpException with the envelope, not its body, and captures it', async () => {
    const capture = jest.spyOn(logger, 'errorWithCapture')
    const res = await request(app.getHttpServer()).get(`${PROBE_PATH}/bad-gateway`)
    expect(res.status).toBe(502)
    expect(res.body).toEqual({ statusCode: 502, code: 'INTERNAL', message: 'Internal server error.' })
    expect(res.text).not.toContain('secret')
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('answers a deliberate 503 outside the health route with the envelope; logged, not captured', async () => {
    const capture = jest.spyOn(logger, 'errorWithCapture')
    const error = jest.spyOn(logger, 'error')
    const res = await request(app.getHttpServer()).get(`${PROBE_PATH}/unavailable`)
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ statusCode: 503, code: 'INTERNAL', message: 'Internal server error.' })
    expect(res.text).not.toContain('secret')
    expect(capture).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalledWith({ message: 'Unhandled exception', code: 'UNHANDLED_EXCEPTION' })
  })

  it('logs a CENTRE_SUSPENDED 503 at warn with its code: neither an error nor captured (T3b review)', async () => {
    const capture = jest.spyOn(logger, 'errorWithCapture')
    const error = jest.spyOn(logger, 'error')
    const warn = jest.spyOn(logger, 'warn')
    const res = await request(app.getHttpServer()).get(`${PROBE_PATH}/suspended`)
    expect(res.status).toBe(503)
    expect(res.body).toEqual({ statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' })
    expect(capture).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith({ message: 'Centre suspended', code: 'CENTRE_SUSPENDED' })
  })
})
