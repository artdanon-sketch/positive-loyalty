import { z } from 'zod'

import { DialogDelivery, DialogFailure, DialogReach, DialogRefusal } from './guest-dialog.js'
import { GuestPromoCode, PosPromoGuest, PromoCodeProblem } from './guest-promo-code.js'

/**
 * Промокод конкретному гостю (26.12.2026): найти по нику Telegram, написать ботом, пригласить.
 * docs/02, разделы 2.19 и 3.12. Спрашивает сервер кассы POSitive ключом связки.
 */

/** Ник Telegram из любой записи — `@ira`, `t.me/ira`, `Ira` — к одному виду. null — это не ник. */
export const normalizeTelegramUsername = (raw: string): string | null => {
  const name = raw
    .trim()
    .replace(/^(?:https?:\/\/)?(?:t|telegram)\.me\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '')
    .toLowerCase()

  return /^[a-z][a-z0-9_]{3,31}$/.test(name) ? name : null
}

export const FindPromoRecipientInput = z
  .object({ username: z.string().trim().min(1).max(100) })
  .strict()
export type FindPromoRecipientInput = z.infer<typeof FindPromoRecipientInput>

export const PromoRecipient = z.object({
  guestId: z.string(),
  displayName: z.string().nullable(),
  /** Числовой id Telegram: боту сайта и сверке. Ник для этого не годится — он переходит к другим. */
  telegramId: z.string(),
  guest: PosPromoGuest,
  reach: DialogReach,
})
export type PromoRecipient = z.infer<typeof PromoRecipient>

/** `unverified` — Telegram не ответил: это не «такого нет», спросить ещё раз. */
export const FindPromoRecipientResult = z.discriminatedUnion('state', [
  z.object({ state: z.literal('found'), recipient: PromoRecipient }),
  z.object({ state: z.literal('not_found') }),
  z.object({ state: z.literal('unverified') }),
])
export type FindPromoRecipientResult = z.infer<typeof FindPromoRecipientResult>

/** Начало ссылки-приглашения: касса дописывает к нему одноразовый ключ. null — ссылку дать не можем. */
export const PromoInviteLink = z.object({ prefix: z.string().nullable() })
export type PromoInviteLink = z.infer<typeof PromoInviteLink>

export const SendPromoMessageInput = z
  .object({
    guestId: z.uuid(),
    promoId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
    /** Новая попытка — только после точного отказа. Повтор той же не шлёт второе сообщение. */
    attempt: z.number().int().min(1).max(1000),
    text: z.string().trim().min(1).max(2000),
  })
  .strict()
export type SendPromoMessageInput = z.infer<typeof SendPromoMessageInput>

export const SendPromoMessageResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    repeated: z.boolean(),
    delivery: DialogDelivery,
    failure: DialogFailure.nullable(),
  }),
  z.object({
    ok: z.literal(false),
    refusal: z.union([DialogRefusal, z.enum(['NOT_FOUND', 'UNANSWERED_LIMIT', 'KEY_REUSED'])]),
  }),
])
export type SendPromoMessageResult = z.infer<typeof SendPromoMessageResult>

// ─── Приглашение ─────────────────────────────────────────────────────────────

/**
 * Ключ одноразовой ссылки. Ровно 22 знака без `_` и `-`: `<заведение>_gift_<ключ>` занимает
 * все 64 знака, которые Telegram пропускает в `t.me/<бот>?start=`.
 */
export const PromoInviteKey = z.string().regex(/^[A-Za-z0-9]{22}$/)

export const ClaimPromoInviteInput = z.object({ tenantId: z.uuid(), key: PromoInviteKey }).strict()
export type ClaimPromoInviteInput = z.infer<typeof ClaimPromoInviteInput>

export const ClaimPromoInviteResult = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    already: z.boolean(),
    /** От кого подарок: «Подарок от Данила добавлен в вашу карту». */
    senderName: z.string().nullable(),
    item: GuestPromoCode,
  }),
  z.object({ ok: z.literal(false), problem: PromoCodeProblem }),
])
export type ClaimPromoInviteResult = z.infer<typeof ClaimPromoInviteResult>

export const giftStartPrefix = (tenantId: string): string => `${tenantId}_gift_`

/** `/start <заведение>_gift_<ключ>`. null — это не приглашение. */
export const decodeGiftStart = (param: string | null | undefined): ClaimPromoInviteInput | null => {
  const [tenantId, tag, key, ...rest] = (param ?? '').split('_')
  const parsed = ClaimPromoInviteInput.safeParse({ tenantId, key })

  return tag === 'gift' && rest.length === 0 && parsed.success ? parsed.data : null
}

/** Адрес карты с приглашением: им же открывает карту кнопка бота. */
export const giftCardPrefix = (app: string, tenantId: string): string =>
  `${app.replace(/\/+$/, '')}/?venue=${tenantId}&gift=`

export const giftCardUrl = (app: string, gift: ClaimPromoInviteInput): string =>
  `${giftCardPrefix(app, gift.tenantId)}${gift.key}`
