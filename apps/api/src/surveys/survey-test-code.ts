import { createHmac, timingSafeEqual } from 'node:crypto'

import { getEnv } from '../common/config/env'

/**
 * Код ссылки «Отправить себе на пробу» — `t.me/<бот>?start=<код>`.
 *
 * ПОДПИСАН, А НЕ ЗАПИСАН В БАЗУ: в нём заведение, опрос и час выдачи. Ровно 64 знака — предел
 * Telegram; код входа короче, приглашение друга начинается с номера заведения, поэтому за
 * чужое он не сойдёт. Живёт от часа до двух.
 */

const HOUR_MS = 60 * 60 * 1000
const LENGTH = 64
const SIGNED = 35
const SIGNATURE = 13

const uuidBytes = (id: string): Buffer => Buffer.from(id.replaceAll('-', ''), 'hex')

const uuidOf = (bytes: Buffer): string =>
  bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')

const sign = (body: Buffer): Buffer => {
  const secret = getEnv().accessTokenSecret
  if (secret === '') {
    throw new Error('ACCESS_TOKEN_SECRET не задан: нечем подписать ссылку на пробу')
  }
  const key = createHmac('sha256', secret).update('survey-test-link').digest()
  return createHmac('sha256', key).update(body).digest().subarray(0, SIGNATURE)
}

export const surveyTestCode = (
  tenantId: string,
  surveyId: string,
  now: Date,
): { readonly code: string; readonly expiresAt: Date } => {
  const hour = Math.floor(now.getTime() / HOUR_MS)
  const body = Buffer.concat([uuidBytes(tenantId), uuidBytes(surveyId), Buffer.alloc(3)])
  body.writeUIntBE(hour, 32, 3)
  return {
    code: Buffer.concat([body, sign(body)]).toString('base64url'),
    expiresAt: new Date((hour + 2) * HOUR_MS),
  }
}

/** Ссылки «<заведение>_<что>_<код>» (подарок, приглашение, табличка) бывают той же длины. */
const VENUE_LINK = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}_/

/** Похоже ли на код пробы: по длине, до проверки подписи. */
export const looksLikeTestCode = (payload: string | null): payload is string =>
  payload?.length === LENGTH && !VENUE_LINK.test(payload)

/** null — подделан или устарел. */
export const readTestCode = (
  code: string,
  now: Date,
): { readonly tenantId: string; readonly surveyId: string } | null => {
  const bytes = Buffer.from(code, 'base64url')
  if (bytes.length !== SIGNED + SIGNATURE) {
    return null
  }
  const body = bytes.subarray(0, SIGNED)
  if (!timingSafeEqual(bytes.subarray(SIGNED), sign(body))) {
    return null
  }
  const age = Math.floor(now.getTime() / HOUR_MS) - body.readUIntBE(32, 3)
  return age < 0 || age > 1
    ? null
    : { tenantId: uuidOf(body.subarray(0, 16)), surveyId: uuidOf(body.subarray(16, 32)) }
}
