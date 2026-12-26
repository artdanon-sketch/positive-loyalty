import { z } from 'zod'

import { GuestLocale, PointsIntent } from './guest-profile.js'
import { WalletVisits } from './visit-card.js'
import { WelcomeOffer } from './welcome-offer.js'

/**
 * Гостевой контур: вход по коду и кошелёк.
 * docs/02, разделы 1.1–1.2 и 2.1.
 */

/** Канал доставки кода. SMS появится с провайдером; DEV — код в лог сервера. */
/**
 * Вход через аккаунт: гость нажимает кнопку у поставщика и приносит нам токен.
 *
 * Телефон при этом не спрашивается: ни один из поставщиков его не отдаёт,
 * а требовать номер отдельно значит вернуть трение, ради устранения которого
 * такой вход и добавлялся (docs/01, раздел 4.2).
 */
export const SocialProvider = z.enum(['GOOGLE', 'LINE', 'TELEGRAM'])

export type SocialProvider = z.infer<typeof SocialProvider>

export const SocialLoginInput = z
  .object({
    /**
     * Подписанный поставщиком токен. Длина ограничена сверху не для красоты:
     * без предела сюда можно прислать мегабайт и заставить сервер его разбирать.
     */
    idToken: z.string().min(16).max(8192),
  })
  .strict()

export type SocialLoginInput = z.infer<typeof SocialLoginInput>

/**
 * Вход из мини-приложения Telegram: карта гостя, открытая внутри мессенджера.
 * docs/02, раздел 1.4.
 *
 * ПРИЛОЖЕНИЕ НИЧЕГО НЕ РЕШАЕТ САМО. Оно передаёт строку `initData`, которую
 * Telegram положил в окно при открытии; кто её прислал и когда, решает подпись,
 * а проверяет её сервер ключом бота. Поэтому здесь нет ни имени, ни номера:
 * назваться кем угодно можно, подписаться — нет.
 *
 * Длина ограничена сверху: без предела сюда можно прислать мегабайт и заставить
 * сервер его разбирать (docs/05, раздел 4).
 */
export const TelegramMiniAppInput = z
  .object({
    initData: z.string().min(16).max(4096),
  })
  .strict()

export type TelegramMiniAppInput = z.infer<typeof TelegramMiniAppInput>

export const OtpChannel = z.enum(['DEV', 'SMS', 'TELEGRAM', 'LINE'])
export type OtpChannel = z.infer<typeof OtpChannel>

/**
 * Телефон гостя к виду E.164 до проверки. Поле входа начинается с «+66», и местный
 * номер набирают с нулём: «+66 0812345678» заводил гостя `+660812345678`, которого
 * касса по номеру не находит никогда (круг 1). Ноль после кода страны в E.164 не
 * бывает. Правило здесь, а не в одном клиенте, — его соблюдают все приложения,
 * включая старые сборки.
 */
export const normalizeGuestPhone = (raw: string): string => {
  const compact = raw.replace(/[\s()-]/g, '')

  if (compact.startsWith('+660')) {
    return `+66${compact.slice(4)}`
  }

  // Круг 2, В6: «0910000922» без «+66» — тайский номер, как его пишут на визитке.
  // Только тайские формы (ревью круга 2, Ж3): мобильные 06/08/09 и десять цифр,
  // городские 02–07 и девять. «0412 345 678» австралийца остаётся как есть и не
  // проходит проверку — человек допишет код своей страны. «06 12 34 56 78»
  // француза от тайского мобильного 06 не отличить; поэтому карта перед вводом кода
  // показывает, на какой номер он ушёл (`signin.sentTo`).
  if (/^0[689]\d{8}$|^0[2-7]\d{7}$/.test(compact)) {
    return `+66${compact.slice(1)}`
  }

  return compact
}

/** Телефон после нормализации — E.164. Тем же правилом проверяют клиенты до отправки. */
export const GUEST_PHONE_E164 = /^\+[1-9]\d{7,14}$/

export const OtpRequestInput = z
  .object({
    phone: z
      .string()
      .transform(normalizeGuestPhone)
      .pipe(z.string().regex(GUEST_PHONE_E164, 'Телефон в формате E.164, например +66812345678')),
    channel: OtpChannel.default('DEV'),
  })
  .strict()

export type OtpRequestInput = z.infer<typeof OtpRequestInput>

export const OtpRequestResult = z
  .object({
    requestId: z.uuid(),
    /** Секунды жизни кода. */
    expiresIn: z.number().int().positive(),
    /** Раньше этого не повторять запрос. */
    resendAfter: z.number().int().positive(),
    /**
     * Код подтверждения — ТОЛЬКО вне production, для разработки без SMS.
     * В боевом окружении поле отсутствует всегда; это проверяет тест.
     */
    devCode: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict()

export type OtpRequestResult = z.infer<typeof OtpRequestResult>

export const OtpVerifyInput = z
  .object({
    requestId: z.uuid(),
    code: z.string().regex(/^\d{6}$/, 'Код — шесть цифр'),
    /**
     * Язык, на котором гость видел экран входа (круг 3, Б1). Ставится НОВОМУ
     * гостю — иначе таец получал бы сообщения заведений по-русски, языком базы
     * по умолчанию. Существующему гостю не меняется: свой язык он выбрал сам.
     */
    locale: GuestLocale.optional(),
  })
  .strict()

export type OtpVerifyInput = z.infer<typeof OtpVerifyInput>

export const GuestProfile = z
  .object({
    id: z.uuid(),
    displayName: z.string().nullable(),
    mode: z.enum(['TOURIST', 'RESIDENT']),
    locale: z.string().min(2).max(5),
  })
  .strict()

export type GuestProfile = z.infer<typeof GuestProfile>

export const GuestAuthResult = z
  .object({
    accessToken: z.string().min(1),
    refreshToken: z.string().min(1),
    expiresIn: z.number().int().positive(),
    guest: GuestProfile,
    /** Гость создан этим входом — приветствие и онбординг показываются один раз. */
    isNew: z.boolean(),
  })
  .strict()

export type GuestAuthResult = z.infer<typeof GuestAuthResult>

export const GuestRefreshInput = z.object({ refreshToken: z.string().min(32).max(1024) }).strict()

export type GuestRefreshInput = z.infer<typeof GuestRefreshInput>

/** Участие в кошельке: заведение и баллы в нём. */
export const WalletMembership = z
  .object({
    tenantId: z.uuid(),
    brandName: z.string().min(1),
    points: z.number().int(),
    visitsTotal: z.number().int().nonnegative(),
    lastVisitAt: z.iso.datetime().nullable(),
    isControlGroup: z.boolean(),
    /**
     * Что сгорит ближайшим днём: сколько баллов и когда. null — не сгорает
     * ничего: у заведения нет срока жизни баллов или гость всё потратил.
     *
     * Гость должен узнать заранее, а не постфактум: сгоревшие молча баллы —
     * не экономия заведения, а обиженный человек у стойки.
     */
    expiring: z
      .object({ points: z.number().int().positive(), at: z.iso.datetime() })
      .strict()
      .nullable()
      .default(null),
    /** Статус гостя в заведении. null — лестницы статусов в заведении нет. */
    tier: z.object({ name: z.string() }).strict().nullable(),
    /**
     * Сколько осталось до следующего статуса — хватит любого из условий.
     * Суммы в минорных единицах. null — выше некуда, статус назначен вручную
     * или лестницы нет.
     */
    nextTier: z
      .object({
        name: z.string(),
        spentLeft: z.number().int().nonnegative().nullable(),
        visitsLeft: z.number().int().nonnegative().nullable(),
      })
      .strict()
      .nullable(),
    /**
     * Разовые баллы за приглашённого друга, в минорных единицах. null — приглашать
     * здесь незачем: заведение приглашения не включило или гость в группе сравнения.
     * 0 — разовой награды нет, но есть процент с покупок друзей (раздел 5.6.2).
     * Кнопка «Пригласить друга» показывается только при числе (docs/02, раздел 2.5).
     */
    inviteReward: z.number().int().nonnegative().nullable(),
    /**
     * Сайт заведения для кнопки «Заказать» (order-link.ts); null — заказа из приложения нет.
     * Только в ответе `?detail=1`: строгая схема старых сборок приложения поля не знает.
     */
    orderUrl: z.string().nullable().optional(),
    /**
     * У заведения свой Telegram-бот: кнопка «Получать сообщения от заведения» работает.
     * false — кнопка видна неактивной, «Пока недоступно» (владелец 15.12.2026).
     * Только в ответе `?detail=1`, как `orderUrl`.
     */
    venueBot: z.boolean().optional(),
    /**
     * Приветственные баллы, которые гость ещё получит: «за первую покупку» или «при первом
     * визите», а их не было. Карта пишет «🎁 ฿50 баллами за первую покупку» вместо пустоты —
     * владелец 15.12.2026: «если я вступил в систему лояльности — где мой стартовый бонус?».
     * null — ждать нечего. Только в ответе `?detail=1`, как `orderUrl`.
     */
    welcomePending: WelcomeOffer.nullable().optional(),
    /**
     * Гость — блогер-партнёр этого заведения: в карте раздел «Я партнёр» (docs/02,
     * раздел 2.15). Только в ответе `?partner=1`: сборки до 173 просят `detail=2`, а поля не знают.
     */
    partner: z.boolean().optional(),
    /**
     * «Единая сеть» (points-network.ts): у заведений с одним значением баллы ОБЩИЕ, и `points`
     * у них — одна и та же сумма, а не две разные. Карта показывает её один раз (владелец
     * 24.12.2026: «нет пояснения что это единые»). null — баллы только этого заведения.
     * Только в ответе `?shared=1`: строгая схема сборок, которые уже на телефонах, поля не знает.
     */
    sharedPoints: z.string().nullable().optional(),
    /**
     * Карточка посещений: «5 из 9» и готовые подарки на плитке карты; `withPoints: false` —
     * баллов в заведении нет, и число `points` не показываем. null — карточки нет.
     * Только в ответе `?visits=1`: строгая схема сборок, которые уже на телефонах, поля не знает.
     */
    visits: WalletVisits.nullable().optional(),
  })
  .strict()

export type WalletMembership = z.infer<typeof WalletMembership>

/** Сколько ждать и сколько осталось. Секунды считает СЕРВЕР — часам телефона не верим. */
export const WalletSpecial = z
  .object({
    /** До начала. 0 — уже действует. */
    startsInSec: z.number().int().nonnegative(),
    /** До конца. */
    endsInSec: z.number().int().nonnegative(),
    /** «на чек от ฿500, до 18 декабря включительно» — на языке гостя. */
    terms: z.string(),
  })
  .strict()

export type WalletSpecial = z.infer<typeof WalletSpecial>

/**
 * Промокод в кошельке гостя. docs/02, раздел 2.1.
 *
 * Это подарок, который гость получил и ещё не потратил: партнёрская награда
 * от соседнего заведения или акция того, куда он ходит. Показывается ровно
 * то, что нужно у стойки: что дают, где, какой код и до какого числа.
 */
export const WalletVoucher = z
  .object({
    grantId: z.uuid(),
    offerId: z.uuid(),
    /** Заведение, где подарок действует. Не то, где его заработали. */
    tenantId: z.uuid(),
    venue: z.string().min(1),
    /** `null` — у акции нет названия. Код всё равно годен. */
    title: z.string().nullable(),
    /** Код, который гость показывает кассиру. */
    code: z.string().min(1),
    expiresAt: z.iso.datetime(),
    /**
     * Сколько дней осталось. Считает СЕРВЕР, а не приложение.
     *
     * Дело не в удобстве. Часы приложения — это часы телефона: их можно
     * перевести, они врут в роуминге и живут в чужом поясе. Срок подарка
     * решает заведение, и спорить у стойки гость будет с сервером, а не
     * со своим телефоном.
     *
     * Ноль — истекает сегодня. Отрицательных не бывает: просроченные
     * в кошелёк не попадают вовсе.
     */
    expiresInDays: z.number().int().nonnegative(),
    /**
     * Как воспользоваться, по шагам. Приходит С СЕРВЕРА, а не собирается
     * на клиенте: иначе четыре языка Пхукета разъедутся между приложениями.
     */
    howTo: z.array(z.string()),
    /**
     * Подарок соседа по партнёрству (акция с видимостью PARTNER, docs/07): `venue` —
     * заведение, которое дарит. Карта показывает такие блоком «От соседей».
     * Только в ответе `?detail=1`: строгая схема старых сборок приложения поля не знает.
     */
    partner: z.boolean().optional(),
    /**
     * Спецпредложение («купил на ฿800 — завтра скидка ฿150»): карточка с обратным отсчётом.
     * null — обычный подарок. Только в ответе `?offers=1`: строгая схема сборок, которые уже
     * на телефонах, поля не знает.
     */
    special: WalletSpecial.nullable().optional(),
  })
  .strict()

export type WalletVoucher = z.infer<typeof WalletVoucher>

export const GuestWallet = z
  .object({
    /** Сумма баллов по всем заведениям; общий баланс единой сети — один раз. */
    totalPoints: z.number().int(),
    memberships: z.array(WalletMembership),
    /**
     * Непотраченные промокоды. Пустой список — норма.
     *
     * Погашенные и просроченные сюда не попадают: кошелёк отвечает на вопрос
     * «что я могу получить сейчас», а не «что у меня когда-то было». История
     * подарков — отдельный экран, которого пока нет.
     */
    vouchers: z.array(WalletVoucher),
    /** «Коплю / Трачу» (`intent=1`). null — гость ещё не выбирал; нет поля — сервер старше карты. */
    pointsIntent: PointsIntent.nullable().optional(),
  })
  .strict()

export type GuestWallet = z.infer<typeof GuestWallet>

/**
 * «Сэкономили за всё время» — сколько баллов гость потратил на оплату чеков во всех
 * заведениях, за вычетом отменённых оплат. Подарки за баллы не входят: это обмен. В минорных единицах (баллы = сатанги).
 *
 * Скидка заведений в режиме DISCOUNT сюда НЕ входит: в журнале её нет, она живёт
 * только в чеке кассы. Считать её по ставке задним числом — выдумывать цифру.
 */
export const GuestSavings = z
  .object({
    saved: z.number().int().nonnegative(),
  })
  .strict()

export type GuestSavings = z.infer<typeof GuestSavings>

/**
 * Чем гость может войти: телефон и привязанные аккаунты. Экран «Профиль → Способы входа».
 * Отдельный ответ, а не поле `GuestMe`: строгая схема старых сборок APK уронила бы профиль.
 * Ни номера, ни почты здесь нет — только «есть ли».
 */
export const GuestLoginMethod = z.enum(['PHONE', 'GOOGLE', 'TELEGRAM', 'LINE'])

export type GuestLoginMethod = z.infer<typeof GuestLoginMethod>

export const GuestLogins = z
  .object({
    methods: z.array(GuestLoginMethod.catch('PHONE')),
  })
  .strict()

export type GuestLogins = z.infer<typeof GuestLogins>

export const GuestMe = GuestProfile.extend({
  /** Маскированный телефон: «+66 •• •• 4821». Полный гостю не нужен — он свой знает. */
  /** null — гость вошёл через аккаунт и номер не оставлял. */
  phoneMasked: z.string().min(1).nullable(),
  /** День рождения, `YYYY-MM-DD`. null — не указан (docs/02, раздел 2.7). */
  birthday: z.iso.date().nullable(),
}).strict()

export type GuestMe = z.infer<typeof GuestMe>

/**
 * Код карты гостя: шесть цифр под QR — для кассы без 2D-сканера.
 * Без ведущего нуля: касса POSitive читает «0…» как тайский номер (+66…).
 */
export const GuestCardCode = z.string().regex(/^[1-9]\d{5}$/, 'Код карты — шесть цифр')

export type GuestCardCode = z.infer<typeof GuestCardCode>

/** Токен для показа на кассе. */
export const GuestQrToken = z
  .object({
    token: z.string().min(1),
    expiresIn: z.number().int().positive(),
  })
  .strict()

export type GuestQrToken = z.infer<typeof GuestQrToken>

/**
 * Шесть цифр под QR: кассир вводит их руками, если сканера нет. Живёт как токен.
 *
 * ОТДЕЛЬНЫЙ ОТВЕТ, А НЕ ПОЛЕ В GuestQrToken. Ответы гостевого API клиент разбирает
 * строгой схемой, а приложение для Android везёт веб-часть внутри себя: новое поле
 * в старом ответе уронило бы QR у всех, кто не обновил приложение.
 */
export const GuestCardCodeResult = z
  .object({
    code: GuestCardCode,
    expiresIn: z.number().int().positive(),
  })
  .strict()

export type GuestCardCodeResult = z.infer<typeof GuestCardCodeResult>

/**
 * Вход через Telegram. docs/02, раздел 1 — третий способ рядом с кодом и Google.
 *
 * ПОЧЕМУ НЕ ТАК, КАК У GOOGLE. У Google гость нажимает кнопку прямо на странице
 * и приносит нам подписанный токен одним движением. Telegram так тоже умеет
 * (Login Widget), но виджет привязан к домену, зарегистрированному у бота,
 * а внутри мобильного приложения адрес страницы — `https://localhost`.
 * Ровно об эту стену уже разбился вход через Google в приложении.
 *
 * Поэтому здесь другой обмен: сервер выдаёт одноразовую ссылку на бота, гость
 * открывает её в Telegram и нажимает «Запустить», бот сообщает серверу, кто
 * это был, а приложение тем временем спрашивает: «уже?». Домен в этом обмене
 * не участвует вовсе — работает и на сайте, и в приложении.
 *
 * ПОБОЧНАЯ ВЫГОДА, РАДИ КОТОРОЙ ВСЁ И ЗАТЕВАЛОСЬ. Гость, нажавший «Запустить»,
 * тем самым разрешил боту себе писать. То есть вместе со входом мы получаем
 * бесплатный канал доставки — тот самый, которым по ТЗ должны уходить коды
 * и уведомления вместо платных SMS (docs/02, раздел 1.1).
 */
export const TelegramLoginStartResult = z
  .object({
    requestId: z.uuid(),
    /**
     * Одноразовый секрет, которым приложение доказывает, что вход начало оно.
     *
     * Без него любой, кто угадал бы `requestId`, забрал бы чужую сессию:
     * подтверждение приходит от бота, а не от того, кто спрашивает результат.
     */
    claimSecret: z.string().min(32).max(128),
    /** Ссылка вида `https://t.me/<бот>?start=<одноразовый код>`. */
    url: z.url(),
    /** Секунды жизни ссылки. */
    expiresIn: z.number().int().positive(),
    /** Не спрашивать результат чаще, чем раз в столько секунд. */
    pollAfter: z.number().int().positive(),
  })
  .strict()

export type TelegramLoginStartResult = z.infer<typeof TelegramLoginStartResult>

export const TelegramClaimInput = z
  .object({
    requestId: z.uuid(),
    claimSecret: z.string().min(32).max(128),
  })
  .strict()

export type TelegramClaimInput = z.infer<typeof TelegramClaimInput>

/**
 * `PENDING` — гость ещё не нажал «Запустить». `READY` — вошёл, токены в ответе.
 * `EXPIRED` — ссылка протухла, сессия уже забрана или секрет не подошёл.
 *
 * Три причины `EXPIRED` намеренно неразличимы снаружи: по разнице ответов
 * видно, существует ли запрос с таким идентификатором.
 */
export const TelegramLoginState = z.enum(['PENDING', 'READY', 'EXPIRED'])

export type TelegramLoginState = z.infer<typeof TelegramLoginState>

export const TelegramClaimResult = z
  .object({
    state: TelegramLoginState,
    /** Заполнено только при `READY`, и только один раз: сессия забирается однократно. */
    session: GuestAuthResult.nullable(),
  })
  .strict()

export type TelegramClaimResult = z.infer<typeof TelegramClaimResult>

/**
 * Что сделать, если у второго входа своя карта с баллами. Владелец 22.12.2026: «да так для
 * связанных заведений как кефир тайнуки».
 * - нет поля — прежний ответ: 409 `LOGIN_HAS_OWN_CARD` (так спрашивают сборки до 22.12);
 * - `ask` — показать гостю, что получится: ответ с `merge`, ничего не меняется;
 * - `confirm` — гость согласился: слить карты одной транзакцией.
 */
export const CardMergeMode = z.enum(['ask', 'confirm'])

export type CardMergeMode = z.infer<typeof CardMergeMode>

/** Привязка Google: токен — доказательство второго входа в этой же сессии. */
export const GuestLinkGoogleInput = SocialLoginInput.extend({
  merge: CardMergeMode.optional(),
}).strict()

export type GuestLinkGoogleInput = z.infer<typeof GuestLinkGoogleInput>

/** Привязка Telegram: подтверждение в боте — доказательство второго входа. */
export const GuestLinkTelegramInput = TelegramClaimInput.extend({
  merge: CardMergeMode.optional(),
}).strict()

export type GuestLinkTelegramInput = z.infer<typeof GuestLinkTelegramInput>

/** Баллы в одном заведении: сколько на этой карте, сколько на второй, сколько станет. */
export const CardMergeVenue = z.object({
  tenantId: z.uuid(),
  venue: z.string(),
  mine: z.number().int(),
  theirs: z.number().int(),
  total: z.number().int(),
})

export type CardMergeVenue = z.infer<typeof CardMergeVenue>

/**
 * «Объединить две карты: X + Y = Z?» — по заведениям второй карты. Пусто — у второй карты
 * только заказы с сайта: баллов складывать нечего, переезжает история заказов.
 */
export const CardMergeOffer = z.object({
  venues: z.array(CardMergeVenue),
})

export type CardMergeOffer = z.infer<typeof CardMergeOffer>

/**
 * Почему карты не сливаются (409 `CARDS_CANNOT_MERGE`, поле `reason`):
 * - `FOREIGN_NETWORK` — среди заведений двух карт есть заведения разных владельцев;
 * - `OPEN_OPERATION` — у одной из карт открыт чек, касса не дослала операцию или заказ в работе;
 * - `LOGIN_CLASH` — на обеих картах вход одного вида (два Google, два телефона);
 * - `NEEDS_STAFF` — на второй карте деньги за друзей или кабинет партнёра: только через заведение.
 */
export const CardMergeRefusal = z.enum([
  'FOREIGN_NETWORK',
  'OPEN_OPERATION',
  'LOGIN_CLASH',
  'NEEDS_STAFF',
])

export type CardMergeRefusal = z.infer<typeof CardMergeRefusal>

/**
 * Привязка второго способа входа к карте вошедшего гостя. docs/02, раздел 1.3.2.
 * `READY` — привязан (или уже был привязан); у Google других ответов не бывает.
 */
export const GuestLinkLoginResult = z.object({
  state: TelegramLoginState,
  /**
   * У второго входа своя карта с баллами, и её можно влить в эту. Приходит ТОЛЬКО на
   * `merge: 'ask'` (вместе с `state: 'PENDING'`): сборки до 22.12.2026 поля не знают
   * и не просят. docs/02, раздел 1.3.3.
   */
  merge: CardMergeOffer.optional(),
})

export type GuestLinkLoginResult = z.infer<typeof GuestLinkLoginResult>

/** Имя бота для ссылки «Открыть в Telegram»; null — бота нет или Telegram не ответил. */
export const TelegramBotName = z.object({ botUsername: z.string().min(1).nullable() })

export type TelegramBotName = z.infer<typeof TelegramBotName>
