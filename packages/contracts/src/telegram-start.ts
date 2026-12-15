import { z } from 'zod'

import { HumanCode } from './code.js'

/**
 * Ссылка в заведение для карты, открытой внутри Telegram: `t.me/<бот>?startapp=<параметр>`.
 *
 * ЗАЧЕМ. Приложения гостя нет в Google Play и App Store, поэтому основной вход —
 * мини-приложение Telegram (решение владельца 15.12.2026: «давай сделаем основной
 * доступ с мини апп… через телеграм»). Табличка на столе должна открывать карту
 * сразу с заведением и источником, как ссылка `/?venue=…&src=…` в браузере.
 *
 * ПОЧЕМУ СВОЙ ФОРМАТ. Telegram передаёт в мини-приложение одну строку `start_param`
 * из алфавита `A-Za-z0-9_-` длиной до 512 знаков: ни `?`, ни `&`, ни `=` в ней
 * быть не может. Знак `_` в id заведения (uuid) и в коде не встречается, поэтому
 * служит разделителем: `<заведение>_src_<код>` или `<заведение>_ref_<код>`.
 */

const KIND_BY_TAG = { src: 'channel', ref: 'referral' } as const

export type TelegramStartKind = (typeof KIND_BY_TAG)[keyof typeof KIND_BY_TAG]

export interface TelegramStart {
  readonly kind: TelegramStartKind
  readonly tenantId: string
  readonly code: string
}

const Parts = z.tuple([z.uuid(), z.enum(['src', 'ref']), HumanCode])

export function encodeTelegramStart(start: TelegramStart): string {
  const tag = start.kind === 'channel' ? 'src' : 'ref'

  return `${start.tenantId}_${tag}_${start.code.toUpperCase()}`
}

/** null — параметра нет или он не наш: такую ссылку молча не принимаем. */
export function decodeTelegramStart(param: string | null | undefined): TelegramStart | null {
  if (typeof param !== 'string' || param.length === 0 || param.length > 512) {
    return null
  }

  const parsed = Parts.safeParse(param.split('_'))
  if (!parsed.success) {
    return null
  }

  const [tenantId, tag, code] = parsed.data

  return { kind: KIND_BY_TAG[tag], tenantId, code }
}
