import { localTime, zonedMoment, addDays } from '@positive/contracts'
import type { GuestHistoryKind, LedgerRefType, LedgerType, SpecialLang } from '@positive/contracts'

import { isReferralShare, isSilentEntry, VOID_GIFT_KEY_PREFIX } from '../core/points-notice'

import { kindOf } from './history-kind'
import { checkText, refundText, singleText } from './points-notice.texts'
import type { SingleKind } from './points-notice.texts'

/**
 * Записи журнала одного гостя → сообщения. docs/02, раздел 5.6.15. Чистые функции.
 *
 * ОДИН ЧЕК — ОДНО СООБЩЕНИЕ. Списание, начисление и приветственные баллы одной покупки — три
 * записи журнала; гостю это одно событие.
 */

export interface NoticeEntry {
  /** Строка очереди. */
  readonly noticeId: string
  readonly id: string
  readonly type: LedgerType
  readonly amount: number
  readonly refType: LedgerRefType | null
  readonly refId: string | null
  readonly idempotencyKey: string
  readonly reversalOfId: string | null
  readonly reversed: {
    readonly type: LedgerType
    readonly refType: LedgerRefType | null
    readonly idempotencyKey: string
  } | null
}

export interface PointsMessage {
  readonly noticeIds: readonly string[]
  readonly text: string
  /** Гость ждёт его прямо сейчас (чек, возврат) — ночью можно со звуком. */
  readonly awaited: boolean
}

export interface ComposedNotices {
  readonly messages: readonly PointsMessage[]
  /** Строки, о которых писать нечего: операция тут же отменена, сводка вышла в ноль. */
  readonly skipped: readonly string[]
}

const SINGLE: Partial<Record<GuestHistoryKind, SingleKind>> = {
  WELCOME: 'WELCOME',
  BIRTHDAY: 'BIRTHDAY',
  REFERRAL_FRIEND: 'FRIEND',
  REFERRAL_FRIEND_VOID: 'FRIEND_VOID',
  GIFT_FOR_POINTS: 'SWAPPED',
  GIFT_CANCELLED: 'SWAP_CANCELLED',
}

const sum = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((total, row) => total + row.amount, 0)

const idsOf = (rows: readonly NoticeEntry[]): string[] => rows.map((row) => row.noticeId)

/** К чему относится запись: чек, возврат, сводка по друзьям или сама по себе. */
const groupOf = (entry: NoticeEntry, kind: GuestHistoryKind): string => {
  if (isReferralShare(entry)) {
    return 'digest'
  }
  if (kind === 'PURCHASE' || kind === 'POINTS_PAYMENT') {
    return `check:${entry.refId ?? entry.id}`
  }
  if (kind === 'REFUND' || kind === 'POINTS_RETURNED') {
    return `refund:${entry.refId ?? entry.id}`
  }
  return `one:${entry.id}`
}

/** Приветственные баллы приходят с чеком, а их возврат — с отменой чека: туда и кладём. */
const joinFirst = (groups: Map<string, NoticeEntry[]>, prefix: string, key: string): void => {
  const host = [...groups.keys()].find((name) => name.startsWith(prefix))
  const rows = groups.get(key)
  if (host === undefined || rows === undefined) {
    return
  }
  groups.get(host)?.push(...rows)
  groups.delete(key)
}

export const composePoints = (
  entries: readonly NoticeEntry[],
  lang: SpecialLang,
): ComposedNotices => {
  // Операция и её отмена в одной пачке — сорвавшаяся оплата: для гостя ничего не произошло.
  const present = new Set(entries.map((entry) => entry.id))
  const undone = new Set(
    entries.flatMap((entry) =>
      entry.reversalOfId !== null && present.has(entry.reversalOfId)
        ? [entry.id, entry.reversalOfId]
        : [],
    ),
  )
  const quiet = entries.filter((entry) => undone.has(entry.id) || isSilentEntry(entry))
  const live = entries.filter((entry) => !quiet.includes(entry))

  const kinds = new Map(live.map((entry) => [entry.id, kindOf(entry, entry.reversed)]))
  const kind = (entry: NoticeEntry): GuestHistoryKind => kinds.get(entry.id) ?? 'OTHER'

  const groups = new Map<string, NoticeEntry[]>()
  for (const entry of live) {
    const key = groupOf(entry, kind(entry))
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }

  for (const entry of live) {
    if (kind(entry) === 'WELCOME') {
      joinFirst(groups, 'check:', `one:${entry.id}`)
    } else if (kind(entry) === 'OTHER' && entry.idempotencyKey.startsWith(VOID_GIFT_KEY_PREFIX)) {
      joinFirst(groups, 'refund:', `one:${entry.id}`)
    }
  }

  const messages: PointsMessage[] = []
  const skipped = idsOf(quiet)

  for (const [key, rows] of groups) {
    const total = sum(rows)

    if (key === 'digest') {
      // Отменённые покупки друзей уже вычтены; в минус сводка не сообщает — это не новость.
      if (total <= 0) {
        skipped.push(...idsOf(rows))
      } else {
        messages.push({
          noticeIds: idsOf(rows),
          text: singleText('FRIENDS_DIGEST', total, lang),
          // Приходит в одиннадцать утра, но после простоя сервера — когда он поднялся, хоть ночью.
          awaited: false,
        })
      }
    } else if (key.startsWith('check:')) {
      messages.push({
        noticeIds: idsOf(rows),
        text: checkText(
          {
            earned: sum(rows.filter((row) => kind(row) === 'PURCHASE')),
            spent: sum(rows.filter((row) => kind(row) === 'POINTS_PAYMENT')),
            welcome: sum(rows.filter((row) => kind(row) === 'WELCOME')),
          },
          lang,
        ),
        awaited: true,
      })
    } else if (key.startsWith('refund:')) {
      messages.push({
        noticeIds: idsOf(rows),
        text: refundText(
          {
            returned: sum(rows.filter((row) => row.amount > 0)),
            taken: sum(rows.filter((row) => row.amount < 0)),
          },
          lang,
        ),
        awaited: true,
      })
    } else {
      const [row] = rows
      const single = row === undefined ? undefined : SINGLE[kind(row)]
      messages.push({
        noticeIds: idsOf(rows),
        text: singleText(single ?? (total > 0 ? 'ADDED' : 'TAKEN'), total, lang),
        awaited: false,
      })
    }
  }

  return { messages, skipped }
}

const NIGHT_FROM = 22 * 60
const NIGHT_TO = 9 * 60

/** Ночь по часам заведения — и когда она кончится; null — день. */
export const nightEnd = (now: Date, timezone: string): Date | null => {
  const { day, minutes } = localTime(now, timezone)

  if (minutes >= NIGHT_FROM) {
    return zonedMoment(addDays(day, 1), NIGHT_TO, timezone)
  }
  return minutes < NIGHT_TO ? zonedMoment(day, NIGHT_TO, timezone) : null
}
