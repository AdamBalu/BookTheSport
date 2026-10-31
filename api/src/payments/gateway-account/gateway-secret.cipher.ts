import { Injectable } from '@nestjs/common'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

import { PaymentProvider } from '../../../generated/prisma'
import { AppConfigService } from '../../config/app-config.service'

const CIPHER = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16

/** What a ciphertext is bound to: it opens only for this centre, provider and merchant. */
export interface SecretOwner {
  centreId: string
  provider: PaymentProvider
  merchantId: string
}

const aadOf = (owner: SecretOwner, keyRef: string): Buffer =>
  Buffer.from(`${owner.centreId}|${owner.provider}|${owner.merchantId}|${keyRef}`, 'utf8')

/**
 * Payments design §2.10: a merchant's secret at rest, as `iv + tag + ciphertext`. `keyRef` names the keyring entry, so a
 * rotated key keeps opening what it sealed. Private to `gateway-account` (dependency-cruiser `gateway-cipher-private`).
 */
@Injectable()
export class GatewaySecretCipher {
  private readonly keys: ReadonlyMap<string, Buffer>
  private readonly activeKeyRef: string

  constructor(config: AppConfigService) {
    const { secretKeys, secretKeyId } = config.payments
    if (!secretKeys.has(secretKeyId)) throw new Error('PAYMENT_SECRET_KEY_ID names no key in PAYMENT_SECRET_KEYS.')
    this.keys = secretKeys
    this.activeKeyRef = secretKeyId
  }

  encrypt(owner: SecretOwner, secret: string): { ciphertext: Buffer<ArrayBuffer>; keyRef: string } {
    const keyRef = this.activeKeyRef
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(CIPHER, this.keyOf(keyRef), iv, { authTagLength: TAG_BYTES })
    cipher.setAAD(aadOf(owner, keyRef))
    const body = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
    return { ciphertext: Buffer.concat([iv, cipher.getAuthTag(), body]), keyRef }
  }

  /** Throws on a wrong key, a wrong owner or a changed ciphertext; the error names no value. */
  decrypt(owner: SecretOwner, keyRef: string, ciphertext: Uint8Array): string {
    const sealed = Buffer.from(ciphertext)
    const decipher = createDecipheriv(CIPHER, this.keyOf(keyRef), sealed.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    })
    decipher.setAAD(aadOf(owner, keyRef))
    decipher.setAuthTag(sealed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
    return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
  }

  private keyOf(keyRef: string): Buffer {
    const key = this.keys.get(keyRef)
    if (!key) throw new Error('A gateway secret names a key that is not in PAYMENT_SECRET_KEYS.')
    return key
  }
}
