import { createHash } from 'node:crypto'

import { BadRequestException } from '@nestjs/common'
import { BRAND_IMAGE_MAX_BYTES } from '@positive/contracts'

import { imageType } from '../core/venue-brand'

/** Картинка из запроса: байты, вид по первым байтам и начало SHA-256 для адреса. */
export function readImage(data: string): {
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly type: string
  readonly hash: string
} {
  const bytes = Uint8Array.from(Buffer.from(data, 'base64'))
  const type = imageType(bytes)

  if (type === null || bytes.length > BRAND_IMAGE_MAX_BYTES) {
    throw new BadRequestException({
      error: {
        code: 'BRAND_IMAGE_INVALID',
        message: 'Нужна картинка PNG, JPEG или WebP не больше 70 КБ',
      },
    })
  }

  return { bytes, type, hash: createHash('sha256').update(bytes).digest('hex').slice(0, 12) }
}
