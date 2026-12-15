import { z } from 'zod'

import { LedgerType } from './ledger.js'

/**
 * История операций гостя. docs/02, раздел 2.11.
 *
 * ЗАЧЕМ. Карта показывает, СКОЛЬКО баллов, и молчит о том, ЗА ЧТО. Пока цифра
 * растёт, вопросов нет; спор начинается у стойки, когда гость уверен, что баллов
 * было больше. История — единственный ответ на «а куда делось»: те же записи,
 * что видит владелец в бэк-офисе, только свои.
 *
 * ОДНА ЛЕНТА НА ВСЕ ЗАВЕДЕНИЯ, как и кошелёк: карта общая, и раскладывать одну
 * историю по вкладкам заведений значит заставить гостя искать, в каком из них
 * была операция, которую он и так помнит по дате.
 *
 * ОТМЕНЁННЫЕ ЧЕКИ ВИДНЫ. Убрать их из истории — значит соврать: гость помнит
 * начисление, которого «вдруг» не стало. Отмена приходит своей строкой.
 */

/**
 * ЗА ЧТО — по смыслу, а не по типу записи (круг 1, В6). `GRANT` бывает и
 * приветственными баллами, и наградой за друга, и подарком ко дню рождения;
 * `REVERSAL` — и возвратом чека, и отменой подарка. Гостю нужна разница.
 */
export const GuestHistoryKind = z.enum([
  'PURCHASE',
  'POINTS_PAYMENT',
  'REFUND',
  'GIFT_FOR_POINTS',
  'GIFT_CANCELLED',
  'WELCOME',
  'REFERRAL_FRIEND',
  'REFERRAL_SHARE',
  'REFERRAL_SHARE_VOID',
  'REFERRAL_FRIEND_VOID',
  'POINTS_RETURNED',
  'BIRTHDAY',
  'BROADCAST_GIFT',
  'GIFT',
  'MANUAL',
  'EXPIRE',
  'OTHER',
])

export type GuestHistoryKind = z.infer<typeof GuestHistoryKind>

/**
 * Группы фильтра истории — по `kind` (history-kind.ts в API). PURCHASES — покупка,
 * оплата баллами, возврат и их отмены. EXPIRED — сгоревшие баллы. REWARDS — остальное:
 * приветственные, за друзей, день рождения, подарки (и за баллы), ручные правки. FRIENDS — часть
 * наград: только записи приглашений (refType `referral`) — вкладка «История» в «Друзьях».
 */
export const GuestHistoryGroup = z.enum(['REWARDS', 'PURCHASES', 'EXPIRED', 'FRIENDS'])

export type GuestHistoryGroup = z.infer<typeof GuestHistoryGroup>

/** Сколько записей отдаём за раз. Дальше — «показать ещё». */
export const GUEST_HISTORY_PAGE = 20

export const GuestHistoryEntry = z
  .object({
    id: z.uuid(),
    /** Когда операция произошла (а не когда мы о ней узнали). */
    at: z.iso.datetime(),
    tenantId: z.uuid(),
    /** Имя заведения: в общей ленте без него запись не читается. */
    venue: z.string(),
    type: LedgerType,
    /** Знаковое: + начисление, − списание. */
    points: z.number().int(),
    /** Сумма чека в минорных единицах. null — операция без чека. */
    basisAmount: z.number().int().nullable(),
    /** Баланс в этом заведении после операции. */
    balanceAfter: z.number().int(),
    /**
     * Только при `detail=1`. Необязательные — ради старых сборок приложения: они
     * разбирают ответ строгой схемой и не просят `detail`, значит полей не получат.
     */
    // `.catch`: вид, которого эта сборка не знает (сервер новее), — общая подпись,
    // а не ошибка разбора всей страницы истории (ревью круга 1, Ж4).
    kind: GuestHistoryKind.catch('OTHER').optional(),
    /** Уточнение к подписи: название подарка за баллы. null — уточнять нечем. */
    note: z.string().nullable().optional(),
  })
  .strict()

export type GuestHistoryEntry = z.infer<typeof GuestHistoryEntry>

export const GuestHistory = z
  .object({
    items: z.array(GuestHistoryEntry),
    /** Есть ли что показывать дальше. Общее число не считаем: оно не нужно. */
    hasMore: z.boolean(),
  })
  .strict()

export type GuestHistory = z.infer<typeof GuestHistory>

export const GuestHistoryQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(GUEST_HISTORY_PAGE).default(GUEST_HISTORY_PAGE),
    offset: z.coerce.number().int().min(0).default(0),
    /** Только это заведение. Пусто — все. */
    tenantId: z.uuid().optional(),
    /** `1` — добавить в записи `kind` и `note`. См. пояснение у полей. */
    detail: z.literal('1').optional(),
    /**
     * Фильтр экрана «История операций»: награды, покупки или сгоревшее.
     * Фильтрует сервер, а не приложение: иначе страница из двадцати записей
     * могла прийти пустой при «есть ещё», и гость решил бы, что истории нет.
     */
    group: GuestHistoryGroup.optional(),
  })
  .strict()

export type GuestHistoryQuery = z.infer<typeof GuestHistoryQuery>
