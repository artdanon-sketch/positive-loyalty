import { createHmac } from 'node:crypto'

import { GuestPromoCode, PromoCodeProblem } from '@positive/contracts'
import type { PosPromoGuest } from '@positive/contracts'
import { z } from 'zod'

import { getEnv } from '../common/config/env'

/**
 * Запросы о промокодах гостя в POSitive: `POST /public/loyalty/guest-promos/{list|claim}`.
 *
 * Адрес — из окружения, а не из связки: иначе запрос, подписанный ключом заведения,
 * можно было бы направить куда угодно. Подпись — ключом связки, но с меткой
 * назначения: запрос кассы к нам (`webhook-signature.ts`) сюда не подставить.
 * Другая сторона — `guest-promo.wallet.controller.ts` в репозитории POSitive.
 */

const TIMEOUT_MS = 5_000

export interface PositiveLink {
  posMerchantId: string
  webhookSecret: string
}

export const signPromoRequest = (
  action: string,
  timestamp: number,
  body: string,
  secret: string,
): string =>
  `sha256=${createHmac('sha256', secret)
    .update(`guest-promos/${action}:${String(timestamp)}.${body}`)
    .digest('hex')}`

/** Код от POSitive: `siteVenues` — связки точек, чей сайт его принимает. Гостю не уходит. */
const PositivePromo = GuestPromoCode.omit({ order: true }).extend({
  siteVenues: z.array(z.string()).default([]),
})
export type PositivePromo = z.infer<typeof PositivePromo>

/** Связки всех точек аккаунта: ответ уже про них, вторую точку не спрашиваем. */
const Covers = z.array(z.string()).default([])
const ListReply = z.object({ covers: Covers, items: z.array(z.unknown()) })
const ClaimReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), covers: Covers, already: z.boolean(), item: PositivePromo }),
  z.object({ ok: z.literal(false), covers: Covers, problem: PromoCodeProblem }),
])
export type PromoClaimReply = z.infer<typeof ClaimReply>

const InviteReply = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    already: z.boolean(),
    senderName: z.string().nullable().default(null),
    item: PositivePromo,
  }),
  z.object({ ok: z.literal(false), problem: PromoCodeProblem }),
])

/** Ответа нет, он не наш или POSitive прежней версии — `null`: раздел скажет «не отвечает». */
const ask = async (
  action: 'list' | 'claim' | 'invite',
  link: PositiveLink,
  payload: object,
): Promise<unknown> => {
  const base = getEnv().positiveApiUrl
  if (base === '') return null

  const body = JSON.stringify({ merchantId: link.posMerchantId, ...payload })
  const timestamp = Math.floor(Date.now() / 1000)
  try {
    const response = await fetch(`${base}/public/loyalty/guest-promos/${action}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-positive-timestamp': String(timestamp),
        'x-positive-signature': signPromoRequest(action, timestamp, body, link.webhookSecret),
      },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

export const listPositivePromos = async (
  link: PositiveLink,
  guest: PosPromoGuest,
): Promise<{ covers: string[]; items: PositivePromo[] } | null> => {
  const reply = ListReply.safeParse(await ask('list', link, guest))
  if (!reply.success) return null
  return {
    covers: reply.data.covers,
    // Вид, которого мы ещё не знаем, не роняет остальные коды гостя.
    items: reply.data.items.flatMap((row) => {
      const item = PositivePromo.safeParse(row)
      return item.success ? [item.data] : []
    }),
  }
}

export const claimPositivePromo = async (
  link: PositiveLink,
  guest: PosPromoGuest,
  code: string,
): Promise<PromoClaimReply | null> => {
  const reply = ClaimReply.safeParse(await ask('claim', link, { ...guest, code }))
  return reply.success ? reply.data : null
}

/** Одноразовое приглашение: кто открыл первым, тому код. `name` — чтобы владелец видел, кто забрал. */
export const claimPositiveInvite = async (
  link: PositiveLink,
  guest: PosPromoGuest,
  key: string,
  name: string | null,
): Promise<z.infer<typeof InviteReply> | null> => {
  const reply = InviteReply.safeParse(await ask('invite', link, { ...guest, key, name }))
  return reply.success ? reply.data : null
}
