import { z } from 'zod'

/**
 * Разбор переменных окружения.
 *
 * Правило: неправильная конфигурация должна ронять процесс на старте, а не через час
 * под нагрузкой. Поэтому парсим один раз при загрузке и бросаем исключение.
 *
 * PII и секреты в сообщение об ошибке не попадают: наружу отдаём только имена переменных
 * и причину, но никогда — значения (docs/05_Безопасность_и_антифрод.md, раздел 10).
 */

const DEV_CORS_ORIGINS = ['http://localhost:5173', 'http://localhost:5174'] as const

const splitList = (raw: string): string[] =>
  raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)

/**
 * В production список origin задаётся только явно: молча подставленный localhost —
 * это дыра, которую никто не заметит до инцидента.
 */
const resolveCorsOrigins = (raw: string | undefined, nodeEnv: NodeEnv): string[] => {
  if (raw !== undefined) {
    return splitList(raw)
  }

  return nodeEnv === 'production' ? [] : [...DEV_CORS_ORIGINS]
}

export const NodeEnv = z.enum(['development', 'test', 'production'])
export type NodeEnv = z.infer<typeof NodeEnv>

const EnvSchema = z
  .object({
    NODE_ENV: NodeEnv.default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    /** Список origin через запятую. В production обязателен: подставлять localhost нельзя. */
    CORS_ORIGINS: z.string().optional(),
    /** Версия сборки, её отдаёт /health. Railway прокидывает сюда номер релиза. */
    APP_VERSION: z.string().min(1).default('0.0.0'),
    /**
     * Секрет подписи access-токенов. Из него берётся tenantId — то есть от него
     * напрямую зависит изоляция заведений: подобрал секрет, выписал себе токен
     * с чужим tenantId. Минимум 32 символа, в production обязателен.
     */
    ACCESS_TOKEN_SECRET: z.string().min(32).optional(),
    /**
     * Схема базы, в которой живёт система лояльности.
     *
     * ЗАЧЕМ ОТДЕЛЬНАЯ ПЕРЕМЕННАЯ. База может быть общей с другим продуктом:
     * у нашей стороны своя схема, у соседа своя. Prisma в этом случае обязана
     * знать имя схемы ЯВНО — драйвер-адаптер без него зашивает в каждый
     * идентификатор литерал `public`, и запросы уходят к соседу, а не к нам.
     * Отказ при этом тихий: если старые таблицы остались в public, приложение
     * молча продолжает читать и писать туда.
     *
     * По умолчанию `public` — ровно сегодняшнее поведение. Переезд на свою
     * схему это отдельный осознанный шаг, а не побочный эффект обновления.
     */
    DATABASE_SCHEMA: z
      .string()
      .regex(
        /^[a-z_][a-z0-9_$]*$/,
        'должно быть идентификатором схемы PostgreSQL в нижнем регистре',
      )
      .default('public'),

    /**
     * Корневой сертификат сервера базы, целиком, в формате PEM.
     *
     * ЗАЧЕМ. Соединение с облачной базой обязано быть зашифровано: иначе пароль
     * и данные гостей идут через интернет открытым текстом. Проверено на живой
     * базе — Supabase пускает и без шифрования, а драйвер по умолчанию его
     * не просит, и никто об этом не сообщает.
     *
     * Шифрование включается всегда, когда база не на этой машине. А вот
     * ПРОВЕРИТЬ, что на том конце действительно она, можно только имея её
     * сертификат: у Supabase он подписан их собственным центром, которого нет
     * в системном списке доверенных.
     *
     * Пусто — шифрование есть, проверки подлинности нет. Это защищает
     * от подслушивания, но не от подмены сервера. Задан — есть и то, и другое.
     */
    DATABASE_SSL_CA: z.string().optional(),

    /**
     * Идентификатор приложения в Google — тот же, что стоит на кнопке входа.
     *
     * СЕКРЕТОМ НЕ ЯВЛЯЕТСЯ: он попадает в код страницы и виден любому. Секрет
     * приложения (client secret) здесь не нужен вовсе — выбран способ входа,
     * где подпись токена проверяется открытыми ключами Google.
     *
     * Зато он ОБЯЗАТЕЛЕН для проверки: в токене есть поле «для кого выписан»,
     * и сверять его не с чем, если идентификатор неизвестен. Тогда подошёл бы
     * любой токен Google, выданный любому другому сайту. Поэтому пусто —
     * значит вход через Google выключен целиком, а не «работает как-нибудь».
     */
    GOOGLE_CLIENT_ID: z.string().optional(),

    /**
     * Ключ бота Telegram — тот, что выдал `@BotFather`.
     *
     * ЭТО НАСТОЯЩИЙ СЕКРЕТ, в отличие от идентификатора Google выше. Кто им
     * владеет — читает всю переписку бота и пишет от его имени. В лог он
     * не попадает никогда, в ответы API — тем более.
     *
     * Формат проверяем здесь же, а не при первом обращении к Telegram:
     * опечатка в переменной окружения должна ронять процесс на старте,
     * а не превращаться в непонятный отказ входа через неделю.
     *
     * Пусто — вход через Telegram выключен целиком.
     */
    TELEGRAM_BOT_TOKEN: z
      .string()
      .regex(/^\d{5,}:[A-Za-z0-9_-]{30,}$/, 'не похоже на ключ бота: ожидается «<число>:<строка>»')
      .optional(),

    /**
     * Адрес приложения гостя — тот, что открывается у гостя в браузере
     * и внутри Telegram.
     *
     * Нужен серверу ровно для двух вещей: поставить боту кнопку «Моя карта»
     * и приложить такую же кнопку к сообщению рассылки. Без него бот работает
     * по-прежнему, просто без кнопок.
     *
     * ТОЛЬКО HTTPS: Telegram открывает мини-приложение исключительно по нему
     * и молча откажется от http-адреса.
     */
    GUEST_APP_URL: z
      .string()
      .url()
      .refine((value) => value.startsWith('https://'), 'Telegram открывает только https')
      .optional(),

    /**
     * Ключи для уведомлений на телефон (Web Push, VAPID).
     *
     * ОТКРЫТЫЙ КЛЮЧ НЕ СЕКРЕТ: он уезжает в браузер гостя при подписке — иначе
     * подписаться не на что. ЗАКРЫТЫЙ — настоящий секрет: кто им владеет, шлёт
     * уведомления нашим гостям от нашего имени.
     *
     * Пусто — уведомления выключены целиком, и рассылки идут только в Telegram.
     * Это состояние среды, а не сбой: на голом сервере без ключей всё остальное
     * обязано работать.
     *
     * VAPID_SUBJECT — адрес, по которому служба доставки (Google, Mozilla)
     * свяжется с нами, если с нашими уведомлениями что-то не так. Требование
     * протокола: `mailto:` или https-адрес.
     */
    /**
     * Свой адрес API — тот, по которому нас видит касса.
     *
     * Нужен ровно для одного: показать владельцу на экране интеграции, куда
     * касса должна слать чеки. Вычислить его из запроса нельзя — за прокси
     * приходит внутренний адрес контейнера, и владелец вписал бы в кассу его.
     *
     * Пусто — на экране честно пишем, что адрес не настроен, вместо того чтобы
     * показать неправильный.
     */
    PUBLIC_API_URL: z.string().url().optional(),

    /**
     * Адрес API POSitive — у неё спрашиваем промокоды гостя («Мои промокоды»).
     * Пусто на боевой — её постоянный адрес; пусто в разработке и тестах — раздел
     * выключен, чтобы локальный стенд не стучался в боевую кассу.
     */
    POSITIVE_API_URL: z.preprocess(
      (value) => (value === '' ? undefined : value),
      z.string().url().optional(),
    ),

    /**
     * Касса POSitive гасит подарки кошелька сама (15.12.2026, «единая лояльность»).
     * `1` — кошелёк перестаёт писать гостю «касса этот код не гасит, покажите
     * администратору». Отдельный выключатель, а не код: лояльность выкладывается
     * раньше кассы, и до её выкладки обещание гостю было бы неправдой.
     */
    POS_TILL_REDEEMS_CODES: z.enum(['0', '1']).optional(),

    /**
     * Общий секрет с сервером POSitive для входа из POSik без пароля (15.12.2026).
     *
     * НАСТОЯЩИЙ СЕКРЕТ: вместе с ключом связки кассы он подписывает билет, по
     * которому выдаётся сессия владельца. Ключ подписи билета выводится из ОБОИХ
     * (`posTicketKey`): одного этого секрета мало — нужен ещё ключ связки
     * конкретного заведения, а одного ключа связки мало — нужен этот секрет.
     * Та же переменная с тем же значением стоит у API POSitive.
     *
     * Пусто — вход по билету выключен целиком, обычный вход по паролю работает.
     */
    POS_LOYALTY_TICKET_SECRET: z.string().min(32).optional(),

    /**
     * Ключ сервисного аккаунта Firebase — уведомления в приложение из APK: Web Push
     * в WebView Android не работает. JSON целиком или он же в base64 (переменную с
     * переносами строк легко испортить при вставке).
     *
     * НАСТОЯЩИЙ СЕКРЕТ. Пусто — в APK уведомлений нет, остальное работает.
     */
    FCM_SERVICE_ACCOUNT: z.string().optional(),

    VAPID_PUBLIC_KEY: z.string().min(40).optional(),
    VAPID_PRIVATE_KEY: z.string().min(20).optional(),
    VAPID_SUBJECT: z
      .string()
      .refine(
        (value) => value.startsWith('mailto:') || value.startsWith('https://'),
        'нужен mailto: или https-адрес',
      )
      .optional(),
  })
  .transform((raw) => ({
    nodeEnv: raw.NODE_ENV,
    port: raw.PORT,
    appVersion: raw.APP_VERSION,
    corsOrigins: resolveCorsOrigins(raw.CORS_ORIGINS, raw.NODE_ENV),
    accessTokenSecret: raw.ACCESS_TOKEN_SECRET ?? '',
    databaseSchema: raw.DATABASE_SCHEMA,
    databaseSslCa: raw.DATABASE_SSL_CA?.trim() === '' ? undefined : raw.DATABASE_SSL_CA,
    googleClientId: raw.GOOGLE_CLIENT_ID?.trim() ?? '',
    telegramBotToken: raw.TELEGRAM_BOT_TOKEN?.trim() ?? '',
    guestAppUrl: raw.GUEST_APP_URL?.trim() ?? '',
    publicApiUrl: raw.PUBLIC_API_URL?.trim().replace(/\/+$/, '') ?? '',
    positiveApiUrl: (
      raw.POSITIVE_API_URL?.trim() ??
      (raw.NODE_ENV === 'production' ? 'https://api-production-b615.up.railway.app/api/v1' : '')
    ).replace(/\/+$/, ''),
    posTillRedeemsCodes: raw.POS_TILL_REDEEMS_CODES === '1',
    posTicketSecret: raw.POS_LOYALTY_TICKET_SECRET?.trim() ?? '',
    vapidPublicKey: raw.VAPID_PUBLIC_KEY?.trim() ?? '',
    vapidPrivateKey: raw.VAPID_PRIVATE_KEY?.trim() ?? '',
    vapidSubject: raw.VAPID_SUBJECT?.trim() ?? '',
    fcmServiceAccount: raw.FCM_SERVICE_ACCOUNT?.trim() ?? '',
  }))

/**
 * ПОЧЕМУ ЗДЕСЬ НЕТ ПРОВЕРКИ «ACCESS_TOKEN_SECRET обязателен в production».
 *
 * Она была здесь и переехала в main.ts — то есть в запуск ТОГО процесса,
 * которому этот секрет действительно нужен.
 *
 * Причина в том, что процессов стало два. Админка платформы (platform-main.ts)
 * читает те же настройки ради схемы базы, но подписывает свои токены ДРУГИМ
 * секретом. Общая проверка потребовала бы выдать ей и ACCESS_TOKEN_SECRET —
 * то есть вручить процессу, который видит все заведения, ключ, которым
 * подписываются токены владельцев. Скомпрометировав панель, им можно было бы
 * выпустить токен любого заведения.
 *
 * Разделение работает в обе стороны, поэтому и проверки разъехались по местам:
 * каждый процесс требует ровно те секреты, которыми пользуется сам.
 */

export type Env = z.infer<typeof EnvSchema>

const describeIssues = (error: z.ZodError): string =>
  error.issues
    .map((issue) => {
      const key = issue.path.join('.')
      return key.length > 0 ? `${key}: ${issue.message}` : issue.message
    })
    .join('; ')

/**
 * Разбирает произвольный источник переменных. Значения наружу не логируются.
 *
 * @throws Error если конфигурация некорректна.
 */
export const loadEnv = (source: Record<string, unknown> = process.env): Env => {
  const parsed = EnvSchema.safeParse(source)

  if (!parsed.success) {
    throw new Error(`Некорректная конфигурация окружения — ${describeIssues(parsed.error)}`)
  }

  if (parsed.data.nodeEnv === 'production' && parsed.data.corsOrigins.length === 0) {
    throw new Error(
      'Некорректная конфигурация окружения — CORS_ORIGINS обязателен в production: ' +
        'браузерные клиенты допускаются только по явному списку доменов',
    )
  }

  return parsed.data
}

let cache: Env | undefined

/** Мемоизированный доступ к конфигурации процесса. */
export const getEnv = (): Env => {
  cache ??= loadEnv(process.env)
  return cache
}

/** Сброс кэша между тестами. В рантайме не используется. */
export const resetEnvCache = (): void => {
  cache = undefined
}
