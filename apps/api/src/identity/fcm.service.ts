import { createSign } from 'node:crypto'

import { Injectable, Logger } from '@nestjs/common'
import { z } from 'zod'

import { getEnv } from '../common/config/env'

/**
 * Firebase Cloud Messaging — уведомления в приложение из APK. docs/02, раздел 2.10.
 *
 * Два запроса вместо библиотеки: подписать заявку ключом сервисного аккаунта,
 * получить токен на час, отправить. `firebase-admin` тянет за собой полсотни
 * пакетов ради того же самого.
 *
 * Ключа нет — сервис выключен, как Web Push без VAPID: остальное работает.
 * Ключ и токены в логи не попадают: наружу — только код ответа.
 */

const ServiceAccount = z.object({
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
})
type ServiceAccount = z.infer<typeof ServiceAccount>

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
const TIMEOUT_MS = 10_000

export type FcmOutcome =
  | { readonly ok: true }
  /** `gone` — приложение удалено: токен больше не оживёт. */
  | { readonly ok: false; readonly reason: string; readonly gone: boolean }

/** JSON сервисного аккаунта, целиком или в base64. Непонятное — `null`, а не падение. */
export const parseServiceAccount = (raw: string): ServiceAccount | null => {
  if (raw === '') {
    return null
  }
  try {
    const json = raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')
    const parsed = ServiceAccount.safeParse(JSON.parse(json))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const base64Url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** Заявка на токен доступа: JWT, подписанный ключом сервисного аккаунта. */
export const signAssertion = (account: ServiceAccount, nowSeconds: number): string => {
  const body = `${base64Url({ alg: 'RS256', typ: 'JWT' })}.${base64Url({
    iss: account.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600,
  })}`
  const signature = createSign('RSA-SHA256').update(body).sign(account.private_key, 'base64url')
  return `${body}.${signature}`
}

@Injectable()
export class FcmService {
  private readonly logger = new Logger(FcmService.name)
  private readonly account: ServiceAccount | null
  private access: { readonly token: string; readonly until: number } | null = null

  constructor() {
    const raw = getEnv().fcmServiceAccount
    this.account = parseServiceAccount(raw)
    if (raw !== '' && this.account === null) {
      this.logger.error('FCM_SERVICE_ACCOUNT не разобран — уведомления в APK выключены')
    }
  }

  get enabled(): boolean {
    return this.account !== null
  }

  async send(
    token: string,
    payload: { readonly title: string; readonly body: string; readonly url?: string },
  ): Promise<FcmOutcome> {
    if (this.account === null) {
      return { ok: false, reason: 'Firebase не настроен', gone: false }
    }

    try {
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(this.account.project_id)}/messages:send`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${await this.accessToken(this.account)}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title: payload.title, body: payload.body },
              // Куда вести по нажатию — путь внутри приложения.
              data: { url: payload.url ?? '/' },
              // Сутки: «курьер выехал», пришедшее завтра, хуже неприсланного.
              android: { priority: 'HIGH', ttl: '86400s' },
            },
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      )

      if (response.ok) {
        return { ok: true }
      }
      if (response.status === 401) {
        this.access = null
      }
      return {
        ok: false,
        reason: `Firebase ответил ${String(response.status)}`,
        gone: response.status === 404,
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message.slice(0, 200) : 'Firebase недоступен'
      this.logger.warn(`Уведомление в APK не ушло: ${reason}`)
      return { ok: false, reason, gone: false }
    }
  }

  private async accessToken(account: ServiceAccount): Promise<string> {
    if (this.access !== null && this.access.until > Date.now()) {
      return this.access.token
    }

    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signAssertion(account, Math.floor(Date.now() / 1000)),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`Google не выдал токен: ${String(response.status)}`)
    }

    const parsed = z
      .object({ access_token: z.string(), expires_in: z.number() })
      .parse(await response.json())
    // Минута запаса: токен не должен истечь между проверкой и отправкой.
    this.access = {
      token: parsed.access_token,
      until: Date.now() + (parsed.expires_in - 60) * 1000,
    }
    return parsed.access_token
  }
}
