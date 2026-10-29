import { ConsoleLogger, Injectable } from '@nestjs/common'
import pino, { Logger } from 'pino'
import * as Sentry from '@sentry/node'

export interface LogRecord extends Record<string, unknown> {
  message: string
  code: string
}

type LogLevel = 'info' | 'warn' | 'error' | 'debug' | 'trace'
type SentryLevel = 'info' | 'warn' | 'error'

@Injectable()
export class CustomLogger extends ConsoleLogger {
  private readonly logger: Logger

  constructor() {
    super()
    const isTest = process.env.NODE_ENV === 'test'
    // `transport` stays a literal property of the pino() call: that is how knip sees the pino-pretty dependency.
    this.logger = isTest
      ? pino({ level: 'info' })
      : pino({
          level: 'info',
          transport: {
            target: 'pino-pretty',
            options: {
              levelFirst: true,
              colorize: true,
              ignore: 'pid,hostname',
              translateTime: 'SYS:standard',
              singleLine: true,
            },
          },
        })
  }

  override log(message: string | LogRecord) {
    this.write('info', message)
    this.sentryLog('info', message)
  }

  override warn(message: string | LogRecord) {
    this.write('warn', message)
    this.sentryLog('warn', message)
  }

  override error(message: string | LogRecord, trace?: string) {
    this.write('error', message, trace)
    this.sentryLog('error', message, trace)
  }

  override debug(message: string | LogRecord) {
    this.write('debug', message)
  }

  override verbose(message: string | LogRecord) {
    this.write('trace', message)
  }

  errorWithCapture(message: string | LogRecord, error?: unknown) {
    Sentry.captureException(this.toError(message, error))
    this.error(message, error instanceof Error ? error.stack : undefined)
  }

  private write(level: LogLevel, message: string | LogRecord, trace?: string) {
    const { text, attributes } = this.normalize(message)
    this.logger[level](trace ? { ...attributes, trace } : attributes, text)
  }

  private sentryLog(level: SentryLevel, message: string | LogRecord, trace?: string) {
    const { text, attributes } = this.normalize(message)
    Sentry.logger[level](text, trace ? { ...attributes, trace } : attributes)
  }

  private toError(message: string | LogRecord, error: unknown): Error {
    return error instanceof Error ? error : new Error(this.normalize(message).text)
  }

  private normalize(message: string | LogRecord): { text: string; attributes: Record<string, unknown> } {
    if (typeof message === 'string') return { text: message, attributes: {} }
    const { message: text, ...attributes } = message
    return { text, attributes }
  }
}
