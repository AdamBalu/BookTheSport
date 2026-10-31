import { ConfigService } from '@nestjs/config'

import { AppConfigService } from '../../src/config/app-config.service'
import { ConfigSchema } from '../../src/config/schema'

/** The mail keys' errors only: the rest of the schema has its own required keys. */
const mailErrors = (env: Record<string, unknown>): string[] => {
  const { error } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return (error?.details ?? [])
    .filter((detail) => /^(SMTP_|MAIL_)/.test(String(detail.path[0])))
    .map((detail) => `${String(detail.path[0])}: ${detail.type}`)
}

const mailOf = (env: Record<string, unknown>) => {
  const { value } = ConfigSchema.validate(env, { abortEarly: false, allowUnknown: true })
  return new AppConfigService(new ConfigService(value as Record<string, unknown>)).mail
}

const DEPLOYED = { SMTP_HOST: 'smtp.example.com', SMTP_PORT: 587, MAIL_FROM_ADDRESS: 'no-reply@example.com' }

describe('Mail configuration (notifications design §4)', () => {
  it.each(['stage', 'production'])('%s refuses to boot without the SMTP host, port and sender', (ENV) => {
    expect(mailErrors({ ENV })).toEqual([
      'SMTP_HOST: any.required',
      'SMTP_PORT: any.required',
      'MAIL_FROM_ADDRESS: any.required',
    ])
    expect(mailErrors({ ENV, ...DEPLOYED })).toEqual([])
  })

  it('development falls back to the local mail catcher, without TLS or credentials', () => {
    expect(mailErrors({ ENV: 'development' })).toEqual([])
    expect(mailOf({ ENV: 'development' })).toEqual({
      host: 'localhost',
      port: 1025,
      secure: false,
      user: undefined,
      password: undefined,
      from: 'no-reply@bookthesport.test',
      requireTls: false,
    })
  })

  it('an empty user and password in .env mean none', () => {
    expect(mailOf({ ENV: 'development', SMTP_USER: '', SMTP_PASSWORD: '' })).toMatchObject({
      user: undefined,
      password: undefined,
    })
  })

  it('stage and production require TLS unless the connection is already secure', () => {
    expect(mailOf({ ENV: 'stage', ...DEPLOYED }).requireTls).toBe(true)
    expect(mailOf({ ENV: 'production', ...DEPLOYED }).requireTls).toBe(true)
    expect(mailOf({ ENV: 'production', ...DEPLOYED, SMTP_SECURE: true })).toMatchObject({
      secure: true,
      requireTls: false,
    })
  })

  it('refuses a sender that is not an address and a port out of range', () => {
    expect(mailErrors({ ENV: 'development', MAIL_FROM_ADDRESS: 'not an address', SMTP_PORT: 70_000 })).toEqual([
      'SMTP_PORT: number.port',
      'MAIL_FROM_ADDRESS: string.email',
    ])
  })
})
