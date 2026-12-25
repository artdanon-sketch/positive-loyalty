import { z } from 'zod'

/**
 * Что гость может изменить о себе. docs/02, раздел 2.12.
 *
 * ИМЯ И ЯЗЫК — И БОЛЬШЕ НИЧЕГО. Телефон меняется входом по новому номеру,
 * день рождения ставится один раз (раздел 2.7), а «турист или резидент» —
 * наблюдение системы, а не анкета: гость, переключивший себя в резиденты ради
 * условий получше, ломает не нам статистику, а себе предложения.
 *
 * ПУСТОЕ ИМЯ — ЭТО «НЕ ПРЕДСТАВИЛСЯ», А НЕ ПУСТАЯ СТРОКА. Кассир видит «Гость»,
 * и это честнее, чем безымянная строка в списке.
 */

export const GuestLocale = z.enum(['ru', 'en', 'th'])
export type GuestLocale = z.infer<typeof GuestLocale>

export const UpdateGuestProfileInput = z
  .object({
    /** Как обращаться. null — гость убрал имя. */
    displayName: z
      .string()
      .trim()
      .min(2, 'Имя слишком короткое')
      .max(60, 'Имя слишком длинное')
      .nullable(),
    /** Язык сообщений и карты. */
    locale: GuestLocale,
  })
  .strict()

export type UpdateGuestProfileInput = z.infer<typeof UpdateGuestProfileInput>

/**
 * Личные сообщения о баллах и подарках: включены, пока гость их не выключит.
 * И ответ `GET`, и запрос, и ответ `PUT /guest/me/notices`. docs/02, раздел 5.6.15.
 */
export const GuestNoticeSettings = z.object({ points: z.boolean() }).strict()
export type GuestNoticeSettings = z.infer<typeof GuestNoticeSettings>

/** Что гость хочет сделать с баллами на кассе: копить или тратить. docs/02, раздел 2.12.1. */
export const PointsIntent = z.enum(['SAVE', 'SPEND'])
export type PointsIntent = z.infer<typeof PointsIntent>

/** И запрос, и ответ `PUT /guest/me/points-intent`. */
export const GuestPointsIntent = z.object({ intent: PointsIntent }).strict()
export type GuestPointsIntent = z.infer<typeof GuestPointsIntent>
