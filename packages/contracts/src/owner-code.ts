import { z } from 'zod'

import { AuthTokens } from './auth.js'

/**
 * Подключить приложение «Владелец» ко всем заведениям сети кодом из POSik (26.12.2026).
 * docs/02, раздел 1.4.5.
 *
 * Пароль открывает одно заведение, сеть — только подтверждение POSik, а кнопка POSik
 * открывает браузер, а не приложение. Поэтому: страница, открытая из POSik, показывает
 * восемь цифр, приложение их вводит, а на странице подтверждают, что телефон свой.
 */

export const OWNER_CODE_LENGTH = 8
export const OWNER_CODE_TTL_SECONDS = 120

/** Цифры можно вводить с пробелами и дефисами: код показан как «4827 1093». */
export const OwnerCode = z
  .string()
  .max(32)
  .transform((raw) => raw.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(/^\d{8}$/, 'Восемь цифр'))

export const OwnerCodeCreated = z.object({
  id: z.uuid(),
  /** Показывается один раз, в базу не пишется. */
  code: z.string(),
  expiresAt: z.iso.datetime(),
})
export type OwnerCodeCreated = z.infer<typeof OwnerCodeCreated>

/**
 * `WAITING` — код ещё не ввели; `ENTERED` — ввели, ждём «Это мой телефон»;
 * `ALLOWED` — подтверждён, телефон входит; `DONE` — вошёл; `CLOSED` — истёк, отклонён, заменён.
 */
export const OwnerCodeStatus = z.enum(['WAITING', 'ENTERED', 'ALLOWED', 'DONE', 'CLOSED'])
export type OwnerCodeStatus = z.infer<typeof OwnerCodeStatus>

export const OwnerCodeState = z.object({
  status: OwnerCodeStatus,
  /** Что за устройство ввело код — по его заголовкам, а не со слов приложения. */
  device: z.string().nullable(),
})
export type OwnerCodeState = z.infer<typeof OwnerCodeState>

export const OwnerCodeDecision = z.object({ allow: z.boolean() }).strict()
export type OwnerCodeDecision = z.infer<typeof OwnerCodeDecision>

export const ClaimOwnerCodeInput = z.object({ code: OwnerCode }).strict()
export type ClaimOwnerCodeInput = z.infer<typeof ClaimOwnerCodeInput>

/** `claimToken` — ключ этого телефона: по нему он забирает вход после подтверждения. */
export const OwnerCodeClaimed = z.object({
  claimToken: z.string(),
  expiresAt: z.iso.datetime(),
})
export type OwnerCodeClaimed = z.infer<typeof OwnerCodeClaimed>

export const RedeemOwnerCodeInput = z.object({ claimToken: z.string().min(32).max(128) }).strict()
export type RedeemOwnerCodeInput = z.infer<typeof RedeemOwnerCodeInput>

/** Пока владелец не подтвердил — `tokens: null`, приложение спрашивает ещё раз. */
export const OwnerCodeRedeemed = z.object({ tokens: AuthTokens.nullable() })
export type OwnerCodeRedeemed = z.infer<typeof OwnerCodeRedeemed>

/** До какого числа открыта сеть. null — вход паролем: открыто одно заведение. */
export const OwnerNetworkAccess = z.object({ until: z.iso.datetime().nullable() })
export type OwnerNetworkAccess = z.infer<typeof OwnerNetworkAccess>
