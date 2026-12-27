import { z } from 'zod'

import { GUEST_PHONE_E164, GuestCardCode, normalizeGuestPhone } from './guest.js'
import { PointsIntent } from './guest-profile.js'
import { ReversalReason } from './ledger.js'
import { PosCashier } from './pos-cashier.js'
import { AppliedOffer, IssuedGrant, SkippedOffer } from './offer-rules.js'
import { TierBadge } from './tier.js'

/**
 * Контракты кассы. docs/02_API_контракты.md, раздел 3.
 *
 * ЧЕГО ЗДЕСЬ ПОКА НЕТ И ПОЧЕМУ. В ТЗ ответы богаче: `availableGrants`, `stamps`,
 * `staffReward`, `riskLevel`. Они опираются на штампы, статусы и risk-модуль
 * (Э1, Срез 5). Выдумывать эти поля пустыми сейчас нельзя: касса начала бы
 * показывать «штампов нет» там, где их не считали.
 *
 * Поэтому здесь честный подмножественный контракт, а не заглушки. Поля приезжают
 * вместе с механикой, которая их наполняет, — как приехали `appliedOffers`,
 * `skippedOffers` и `grantsIssued` с движком правил.
 */

/** Как гость расплатился. Нужно отчётности и разбору спорных операций. */
export const PaidBy = z.enum(['CASH', 'CARD', 'PROMPTPAY', 'OTHER'])
export type PaidBy = z.infer<typeof PaidBy>

export const GuestMode = z.enum(['TOURIST', 'RESIDENT'])
export type GuestMode = z.infer<typeof GuestMode>

/**
 * Поиск гостя на кассе.
 *
 * Ровно один из способов: токен с экрана гостя либо телефон вручную.
 * Ручной ввод разрешён только при `cashierRules.allowManualEntry` — иначе
 * кассир оформляет гостей по чужим номерам и собирает награду за «новых».
 */
/**
 * Правила кассы этого заведения. `GET /v1/pos/config`.
 *
 * Экран кассы обязан знать их ДО того, как кассир нажмёт «посчитать».
 * Иначе выходит так: поле номера чека подписано «необязательно», кассир его
 * пропускает, сервер отвечает `RECEIPT_REQUIRED` — и всё это при госте,
 * который стоит у стойки. Отказывать за то, что мы и так знали, нельзя.
 *
 * Поля повторяют `ProgramConfig.cashierRules` (docs/01, раздел 4.3), но живут
 * отдельным контрактом: кассе незачем видеть ставки начисления, лестницу
 * статусов и мотивацию персонала — это данные бэк-офиса.
 */
/** Тег гостя так, как его видит касса: название и цвет, без служебных полей. */
export const PosTag = z
  .object({
    id: z.uuid(),
    name: z.string().min(1),
    color: z.string().min(1),
  })
  .strict()

export type PosTag = z.infer<typeof PosTag>

export const PosConfig = z
  .object({
    /** Без номера чека операцию не с чем сверить при разборе. */
    requireReceiptNumber: z.boolean(),
    /** Потолок суммы ручного ввода в минорных единицах. null — без потолка. */
    maxManualAmount: z.number().int().positive().nullable(),
    /** Разрешён ли ручной ввод суммы вообще. */
    allowManualEntry: z.boolean(),
    /**
     * Теги, которые кассир может повесить гостю. Пустой список — вешать нечего
     * или нельзя: касса не должна догадываться, что именно из двух.
     */
    tags: z.array(PosTag).default([]),
    /** Показывать ли кассиру вкладку «История» — свои операции за период. */
    showOwnHistory: z.boolean().default(false),
    /** Показывать ли кассиру его показатели в «Профиле»: оценку и выручку смены. */
    showOwnStats: z.boolean().default(false),
    /** Показывать ли вкладку «Пригласить» — QR заведения для записи гостя. */
    allowInvite: z.boolean().default(true),
    /**
     * Баллы за чеки здесь ведёт касса POSitive: сумму не спрашиваем, предрасчёт всё равно
     * откажет `POS_COUNTS_RECEIPTS`. Гость и подарки доступны.
     */
    posCounts: z.boolean().default(false),
    /**
     * Заведение без баллов: здесь отмечают услуги, суммы чека нет. То же говорит
     * `/pos/visit-card`; второй источник нужен, чтобы сбой карточки не закрыл чек там, где
     * баллы есть, и не открыл там, где их нет.
     */
    visitsOnly: z.boolean().default(false),
  })
  .strict()

export type PosConfig = z.infer<typeof PosConfig>

/**
 * Касса POSitive отправляет всё, набранное без точки, как телефон: код «482 173»
 * приходит сюда как `phone=+482173`. Телефонов из шести цифр не бывает (E.164 —
 * от восьми), поэтому такой «телефон» однозначно читается как код карты.
 */
export const cardCodeFromPhone = (phone: string): string | null =>
  phone.startsWith('+') && GuestCardCode.safeParse(phone.slice(1)).success ? phone.slice(1) : null

export const PosGuestQuery = z
  .object({
    // min 6: гостевое приложение кладёт в QR шесть цифр кода карты (16.12.2026), и сканер
    // любой кассы присылает их как token. Контроллер узнаёт их и ищет по коду карты.
    token: z.string().min(6).max(512).optional(),
    // Тот же разбор номера, что у входа гостя: «+66 0812…» — это +66812….
    phone: z
      .string()
      .transform(normalizeGuestPhone)
      .refine(
        (value) => GUEST_PHONE_E164.test(value) || cardCodeFromPhone(value) !== null,
        'Телефон в формате E.164, например +66812345678, или код карты',
      )
      .optional(),
    code: GuestCardCode.optional(),
    /** Участие из заказа с сайта: гость пришёл из приложения, и сайт прислал его подписанную карту. */
    membershipId: z.uuid().optional(),
  })
  .strict()
  .refine(
    (value) =>
      [value.token, value.phone, value.code, value.membershipId].filter(
        (part) => part !== undefined,
      ).length === 1,
    'Нужен ровно один параметр: token, phone, code или membershipId',
  )

export type PosGuestQuery = z.infer<typeof PosGuestQuery>

export const PosGuest = z
  .object({
    guestId: z.uuid(),
    membershipId: z.uuid(),
    displayName: z.string().nullable(),
    /** Участие создаётся при коммите. От этого зависит будущая награда сотруднику. */
    isNew: z.boolean(),
    mode: GuestMode,
    /** Баллы в минорных единицах. */
    points: z.number().int(),
    visitsTotal: z.number().int().nonnegative(),
    /** Средний чек в минорных единицах. null, если визитов ещё не было. */
    avgCheck: z.number().int().nonnegative().nullable(),
    /**
     * Гость в контрольной группе: баллы ему не начисляются, и он это видит.
     * Кассир обязан знать заранее, иначе объяснять придётся постфактум.
     */
    isControlGroup: z.boolean(),
    /**
     * Статус гостя и ставки, по которым считается этот чек. null — лестницы
     * в заведении нет, чек считается по базовым ставкам.
     */
    tier: TierBadge.nullable(),
    /**
     * Теги гостя — то, что заведение о нём помнит: «аллергия на арахис»,
     * «любит у окна». Пустой список приходит и тогда, когда показ тегов
     * кассиру выключен: экран кассы не должен догадываться о настройке.
     */
    tags: z.array(PosTag).default([]),
    /** «Коплю / Трачу» из приложения гостя: кассир не спрашивает. null — гость не выбирал. */
    pointsIntent: PointsIntent.nullable().optional(),
  })
  .strict()

export type PosGuest = z.infer<typeof PosGuest>

/** Добавить гостю тег из справочника заведения. */
export const PosTagInput = z.object({ tagId: z.uuid() }).strict()
export type PosTagInput = z.infer<typeof PosTagInput>

export const PreviewInput = z
  .object({
    membershipId: z.uuid(),
    /** Сумма чека в минорных единицах. Целое: сатанги, а не баты (CLAUDE.md, правило 4). */
    amount: z.number().int().positive(),
    /** Сколько баллов гость просит списать. */
    redeemRequested: z.number().int().nonnegative().default(0),
    receiptNumber: z.string().min(1).max(64).optional(),
    locationId: z.string().min(1).max(64).optional(),
    /**
     * Скидку на кассе не дали: чек уже оплачен целиком. Так досылаются чеки из
     * офлайн-очереди, пробитые без предрасчёта, — кассир не видел скидки, гость
     * заплатил полную цену. В режиме DISCOUNT такой чек получает вместо скидки
     * баллы по той же ставке: иначе гость остался бы и без скидки, и без баллов.
     * В режиме CASHBACK флаг ничего не меняет.
     */
    withoutDiscount: z.boolean().optional(),
    /**
     * Чек команды: ели со скидкой 100%, а `amount` — сумма до неё. Только от сервера кассы
     * (`POS_LINK`) и только без списания. Баллы и статус считаются как обычно; в отчёты, доплаты
     * кассирам, проценты пригласившим и акции такой чек не идёт (docs/02, раздел 3.2).
     */
    teamTest: z.boolean().optional(),
  })
  .strict()

export type PreviewInput = z.infer<typeof PreviewInput>

export const PreviewResult = z
  .object({
    previewId: z.uuid(),
    expiresAt: z.iso.datetime(),
    amount: z.number().int().positive(),
    /**
     * Скидка гостя в этом чеке — режим DISCOUNT (docs/02, раздел 3.2). В режиме
     * CASHBACK и у контрольной группы — 0. Уже вычтена из amountToPay.
     */
    discount: z.number().int().nonnegative(),
    /** Потолок списания: доля чека после скидки, но не больше баланса. */
    maxRedeemable: z.number().int().nonnegative(),
    redeem: z.number().int().nonnegative(),
    /** Сколько взять с гостя деньгами: чек минус скидка минус баллы. */
    amountToPay: z.number().int().nonnegative(),
    pointsToEarn: z.number().int().nonnegative(),
    /**
     * Приветственные баллы за первую покупку — придут вместе с этим чеком,
     * сверх `pointsToEarn`. 0 — не положены (уже были, не первая покупка,
     * выключены, контрольная группа). Кассир называет подарок гостю вслух.
     */
    welcomeBonus: z.number().int().nonnegative(),
    /** Баланс на момент расчёта. Изменился к коммиту — BALANCE_CHANGED. */
    balanceAtPreview: z.number().int(),
    /**
     * Применённые акции — в порядке приоритета. Пустой список честен: акции
     * искали и не нашли подходящих.
     */
    appliedOffers: z.array(AppliedOffer),
    /** Не применившиеся — с причиной, которую кассир скажет гостю (docs/02, раздел 3.2). */
    skippedOffers: z.array(SkippedOffer),
    /**
     * Чей это чек команды — только в ответ на `teamTest`. Касса сверяет гостя со своим списком
     * карт ДО проведения: участие у каждого заведения своё, а гость один.
     */
    teamGuestId: z.uuid().optional(),
  })
  .strict()

export type PreviewResult = z.infer<typeof PreviewResult>

export const CommitInput = z
  .object({
    previewId: z.uuid(),
    /** Идентификатор чека в кассе. Он же ключ идемпотентности операции. */
    receiptId: z.string().min(1).max(64),
    paidBy: PaidBy.optional(),
    /**
     * Что продали: id вида продажи из списка заведения.
     *
     * На коммите, а не на предрасчёте: вид не влияет на арифметику баллов,
     * а предрасчёт отвечает ровно на вопрос «сколько спишется и начислится».
     * Заводить ради него колонку в TransactionPreview значило бы хранить
     * лишнее состояние ради поля, которым он не пользуется.
     *
     * Необязателен: список видов ведут не все заведения.
     */
    saleKindId: z.uuid().optional(),
    /** Кто пробил чек — только от сервера кассы (`POS_LINK`), см. `PosCashier`. */
    cashier: PosCashier.optional(),
  })
  .strict()

export type CommitInput = z.infer<typeof CommitInput>

export const CommitResult = z
  .object({
    transactionId: z.uuid(),
    redeemed: z.number().int().nonnegative(),
    earned: z.number().int().nonnegative(),
    /** Скидка, которую гость получил в этом чеке. Повтор возвращает ту же. */
    discount: z.number().int().nonnegative(),
    /** Приветственные баллы, пришедшие с этим чеком. Входят в `newBalance`. */
    welcomeBonus: z.number().int().nonnegative(),
    newBalance: z.number().int(),
    /** true, если этот же чек уже проводился: повтор вернул первый результат. */
    replayed: z.boolean(),
    /** Промокоды за этот чек. Повтор возвращает те же, а не новые. */
    grantsIssued: z.array(IssuedGrant),
  })
  .strict()

export type CommitResult = z.infer<typeof CommitResult>

/**
 * Отмена проведённого чека. docs/02, раздел 3.5.
 *
 * Причина — тот же перечень, что у компенсаций журнала: второй список
 * «кассовых причин» разъехался бы с первым на первой же правке.
 */
/**
 * Погашение промокода на кассе. docs/02, раздел 3.4.
 *
 * Код гость показывает с экрана телефона, кассир вводит или сканирует.
 * Регистр и пробелы не важны: код читают глазами, а «KATA-200» и «kata 200»
 * для человека одно и то же.
 */
export const RedeemGrantInput = z
  .object({
    code: z.string().trim().min(4).max(32),
    /**
     * Чек, в котором гасят. КЛЮЧ ИДЕМПОТЕНТНОСТИ, а не справка.
     *
     * Повтор с тем же номером возвращает первый ответ вместо «код уже
     * погашен». Без него касса, потерявшая связь после успешного погашения,
     * решила бы, что операция не прошла, — и подарок гостю не отдала.
     *
     * Необязателен: гость может предъявить код и без чека, до заказа.
     * Тогда повтор идемпотентным не будет, и это честно — сопоставить его
     * не с чем.
     */
    receiptId: z.string().trim().min(1).max(64).optional(),
    /** Сколько отдали этим кодом, минорные единицы — в отчёт владельцу. */
    benefit: z.number().int().nonnegative().optional(),
    /** Сколько гость заплатил по чеку после скидки — в отчёт владельцу. */
    paidTotal: z.number().int().nonnegative().optional(),
  })
  .strict()

export type RedeemGrantInput = z.infer<typeof RedeemGrantInput>

export const RedeemGrantResult = z
  .object({
    grantId: z.uuid(),
    code: z.string(),
    offerId: z.uuid(),
    /** Что именно отдать гостю. Пусто, если у акции нет названия. */
    title: z.string().nullable(),
    redeemedAt: z.iso.datetime(),
    /** Повтор того же чека: код уже был погашен этим же чеком. */
    replayed: z.boolean(),
  })
  .strict()

export type RedeemGrantResult = z.infer<typeof RedeemGrantResult>

export const PosVoidInput = z
  .object({
    reason: ReversalReason,
    /**
     * Комментарий. Для кассира в 15-минутном окне — по желанию; менеджеру и
     * владельцу обязателен всегда: их отмена не ограничена окном, и без
     * объяснения такая операция неотличима от заметания следов.
     */
    comment: z.string().trim().min(3).max(300).optional(),
  })
  .strict()

export type PosVoidInput = z.infer<typeof PosVoidInput>

export const PosVoidResult = z
  .object({
    transactionId: z.uuid(),
    /** Компенсированные записи чека: исходная → созданная компенсация. */
    reversals: z
      .array(
        z
          .object({
            entryId: z.uuid(),
            reversalId: z.uuid(),
            /** Знаковое изменение баллов компенсацией. */
            amount: z.number().int(),
          })
          .strict(),
      )
      .min(1),
    newBalance: z.number().int(),
    /** true — этот чек уже отменяли: повтор вернул прежний результат. */
    replayed: z.boolean(),
  })
  .strict()

export type PosVoidResult = z.infer<typeof PosVoidResult>

/**
 * Частичный возврат чека. `POST /v1/pos/transactions/:transactionId/refund`.
 *
 * Суммы — НАКОПЛЕННЫЕ по чеку, а не доля этого возврата: касса досылает
 * возвраты из очереди, и они могут прийти не по порядку или дважды. Сервис
 * дописывает в журнал только разницу между тем, что должно быть снято
 * и возвращено при таких суммах, и тем, что уже снято и возвращено. Опоздавший
 * старый возврат тогда ничего не делает, а не задваивает.
 */
export const PosRefundInput = z
  .object({
    /** Номер возврата на кассе. Ключ идемпотентности этого вызова. */
    refundId: z.string().trim().min(1).max(64),
    /** Сколько денег чека (не баллами) возвращено гостю всего, минорные. */
    refundedMoney: z.number().int().nonnegative().max(2_147_483_647),
    /** Сколько оплаты баллами чека возвращено всего — баллы, те же минорные. */
    refundedPoints: z.number().int().nonnegative().max(2_147_483_647),
  })
  .strict()
  .refine((value) => value.refundedMoney + value.refundedPoints > 0, {
    error: 'возврат на ноль ничего не меняет',
    path: ['refundedMoney'],
  })

export type PosRefundInput = z.infer<typeof PosRefundInput>

export const PosRefundResult = z
  .object({
    transactionId: z.uuid(),
    refundId: z.string(),
    /** Баллы, возвращённые гостю ЭТИМ вызовом (доля оплаты баллами). */
    pointsReturned: z.number().int().nonnegative(),
    /** Баллы, снятые ЭТИМ вызовом (доля начисленного за возвращённые деньги). */
    pointsTakenBack: z.number().int().nonnegative(),
    /** Всего по чеку после вызова. */
    totalReturned: z.number().int().nonnegative(),
    totalTakenBack: z.number().int().nonnegative(),
    newBalance: z.number().int(),
    /** true — этот возврат уже проводили: повтор вернул прежний итог. */
    replayed: z.boolean(),
  })
  .strict()

export type PosRefundResult = z.infer<typeof PosRefundResult>

/**
 * Приложение кассира: вкладки сверх «Счёта». docs/02, раздел 3.9.
 *
 * ЧТО ИЗ ЭТОГО ВИДНО — РЕШАЕТ ВЛАДЕЛЕЦ. Флаги приезжают в `PosConfig`, и касса
 * не рисует вкладку, которой нет: кнопка, ведущая в отказ, хуже отсутствующей.
 */

/** Что показать гостю, чтобы записать его на месте. `GET /v1/pos/invite`. */
export const PosInvite = z
  .object({
    /**
     * Код источника и готовая ссылка для QR. Источник — личный: «Касса · Анна».
     * null — владелец его выключил, и показывать нечего.
     */
    code: z.string().nullable(),
    url: z.string().nullable(),
    /**
     * Название источника. Кассир видит, КУДА запишется гость: иначе заведение
     * однажды обнаружит, что все гости со стойки числятся пришедшими из Instagram.
     */
    source: z.string().nullable(),
  })
  .strict()

export type PosInvite = z.infer<typeof PosInvite>

/** Окно истории. `range` — произвольные даты, остальные считаются по часам заведения. */
export const PosHistoryPeriod = z.enum(['today', 'week', 'month', 'range'])

export type PosHistoryPeriod = z.infer<typeof PosHistoryPeriod>

export const PosHistoryQuery = z
  .object({
    period: PosHistoryPeriod.default('today'),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
  })
  .strict()
  .refine(
    (value) => value.period !== 'range' || (value.from !== undefined && value.to !== undefined),
    {
      error: 'Для произвольного периода нужны обе даты',
    },
  )
  // Даты в виде ГГГГ-ММ-ДД сравниваются как строки. Перевёрнутый период — ошибка
  // ввода, а не «пусто»: пустой список кассир принял бы за пустую смену.
  .refine((value) => value.from === undefined || value.to === undefined || value.from <= value.to, {
    error: 'Начало периода позже конца',
    path: ['to'],
  })

export type PosHistoryQuery = z.infer<typeof PosHistoryQuery>

export const PosHistoryItem = z
  .object({
    id: z.string(),
    occurredAt: z.iso.datetime(),
    /**
     * Имя гостя — кассир узнаёт свой чек по нему. null — гость имени не оставил;
     * подпись «без имени» рисует касса на своём языке, а не сервер на русском.
     */
    guest: z.string().nullable(),
    /** Сумма чека в минорных единицах. */
    amount: z.number().int().nonnegative(),
    /** Начислено баллов. */
    points: z.number().int(),
    /**
     * Чек отменён. В списке он остаётся — иначе кассир не поймёт, куда делся чек,
     * который он только что провёл, — но в итог и в число чеков не входит.
     */
    reversed: z.boolean(),
  })
  .strict()

export type PosHistoryItem = z.infer<typeof PosHistoryItem>

/** Свои операции за период. `GET /v1/pos/history`. Только свои — чужие смены не его дело. */
export const PosHistory = z
  .object({
    /** Самые свежие чеки, не больше 200. */
    items: z.array(PosHistoryItem),
    /**
     * Итог суммой за ВЕСЬ период — как в подвале у UDS — без отменённых чеков.
     * Считается отдельно от списка: у занятого кассира за месяц чеков больше,
     * чем помещается в список, и итог по видимой части был бы враньём.
     */
    total: z.number().int().nonnegative(),
    /** Сколько чеков за период, без отменённых. */
    count: z.number().int().nonnegative(),
    /** В периоде есть чеки старше показанных: касса пишет «показаны последние». */
    hasMore: z.boolean(),
  })
  .strict()

export type PosHistory = z.infer<typeof PosHistory>

/** Показатели кассира. null в `PosMe.stats` — владелец их не открывал. */
export const PosStats = z
  .object({
    /** Выручка за сегодняшнюю смену, минорные единицы. Отменённые чеки не в счёт. */
    shiftRevenue: z.number().int().nonnegative(),
    shiftCount: z.number().int().nonnegative(),
    /** Средняя оценка гостей за 30 дней. null — оценок ещё нет. */
    rating: z.number().nullable(),
  })
  .strict()

export type PosStats = z.infer<typeof PosStats>

/** Кто я и где работаю. `GET /v1/pos/me`. */
export const PosMe = z
  .object({
    displayName: z.string(),
    role: z.enum(['CASHIER', 'MANAGER', 'OWNER']),
    venue: z.string(),
    stats: PosStats.nullable(),
  })
  .strict()

export type PosMe = z.infer<typeof PosMe>
