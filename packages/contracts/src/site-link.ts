import { z } from 'zod'

/**
 * Привязка заказа на сайте к карте BonusOK по QR и по кнопке (31.12.2026).
 *
 * Владелец 31.12.2026: «если бонусок то сайт спрашивает у вас есть бонусок. ответ да тогда сайт показывает
 * кюар далее я телефоном сканирую и у меня заказ привязывается к моему бонусок но важно понимать что не все
 * скачивают программу и у многих доступ через телеграмм».
 *
 * Как: сервер сайта ключом `plsk_…` заводит заявку и получает ДВА секрета. `code` уходит гостю — в QR или
 * в кнопку «Открыть BonusOK» (`/l/<code>`, в Telegram `startapp=l_<code>`, в программе `?link=<code>`).
 * `pollToken` остаётся у сайта: только им можно узнать, чья карта подключена. Кто отсканировал чужой QR,
 * узнаёт лишь имя заведения и знак сверки, а сайту отдаётся одна карта — после «Подключить» вошедшего гостя.
 *
 * Обмен денег здесь нет: часть 1 только называет карту, баллы начисляет касса, как по коду карты.
 */

/** Сколько живёт заявка. Пяти минут хватает войти в BonusOK и нажать «Подключить». */
export const SITE_LINK_TTL_SECONDS = 300

/**
 * Код в ссылке — base64url из 16 случайных байт (22 знака, 128 бит). Короткий, чтобы QR был крупным и
 * `l_<code>` влезал в параметр Telegram (`start`/`startapp`: до 64 знаков `[A-Za-z0-9_-]`).
 */
export const SiteLinkCode = z
  .string()
  .regex(/^[A-Za-z0-9_-]{22}$/, 'Код привязки — 22 знака base64url')
export type SiteLinkCode = z.infer<typeof SiteLinkCode>

/** Секрет опроса — base64url из 32 байт. Границы шире, мусор отсекается сразу. */
export const SiteLinkPollToken = z
  .string()
  .min(32)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/)

/** Знак сверки: тот же на экране сайта и на телефоне. Латиница и цифра — читается на любом языке. */
export const SiteLinkMark = z.string().regex(/^[A-Z][2-9]$/)

/** С чего гость оформляет: на компьютере телефон показывает «вернитесь к компьютеру», на телефоне — «к заказу». */
export const SiteLinkDevice = z.enum(['pc', 'phone'])
export type SiteLinkDevice = z.infer<typeof SiteLinkDevice>

export const SiteLinkStatus = z.enum(['WAITING', 'CONFIRMED', 'DECLINED', 'EXPIRED'])
export type SiteLinkStatus = z.infer<typeof SiteLinkStatus>

/** Тело `POST /integrations/site/link`. */
export const CreateSiteLinkInput = z
  .object({
    /** Кухня заказа: `kefir` / `thainuki` — в каком заведении ключа оформить участие. */
    venue: z.string().max(40).optional(),
    device: SiteLinkDevice,
    /**
     * Адрес сайта, с которого заказ (`location.origin + '/'`). Один ключ обслуживает kefir.asia и thainuki.asia,
     * а корзина живёт в хранилище своего домена: вернуть гостя надо туда, откуда пришёл. Принимается, только
     * если совпадает с адресом заказа одного из заведений ключа; иначе — адрес заведения заявки.
     */
    returnTo: z.string().max(300).optional(),
  })
  .strict()
export type CreateSiteLinkInput = z.infer<typeof CreateSiteLinkInput>

export const SiteLinkCreated = z
  .object({
    code: SiteLinkCode,
    pollToken: SiteLinkPollToken,
    mark: SiteLinkMark,
    expiresAt: z.iso.datetime(),
    /** Ссылка для QR и кнопки: страница карты гостя `/l/<code>`. */
    url: z.url(),
    venue: z.object({ id: z.uuid(), name: z.string() }).strict(),
  })
  .strict()
export type SiteLinkCreated = z.infer<typeof SiteLinkCreated>

/** Тело `POST /integrations/site/link/poll`. Секрет — в теле, а не в адресе: адреса оседают в журналах. */
export const PollSiteLinkInput = z.object({ pollToken: SiteLinkPollToken }).strict()
export type PollSiteLinkInput = z.infer<typeof PollSiteLinkInput>

/** Что сайт узнаёт после «Подключить» — ровно то же, что по шести цифрам карты (`site/card-code`). */
export const SiteLinkPoll = z
  .object({
    status: SiteLinkStatus,
    expiresAt: z.iso.datetime(),
    membershipId: z.uuid().nullable(),
    /** Имя не целиком: «Ан•• К.». */
    name: z.string().nullable(),
    /** Баланс в минорных единицах. */
    points: z.number().int().nullable(),
    venue: z.object({ id: z.uuid(), name: z.string() }).strict(),
  })
  .strict()
export type SiteLinkPoll = z.infer<typeof SiteLinkPoll>

/**
 * `GET /guest/site-link/:code` — без входа: страница «Где у вас BonusOK?» и экран подтверждения.
 * Ни корзины, ни имени, ни телефона: всё, что видит отсканировавший, — заведения и знак.
 */
export const SiteLinkPeek = z
  .object({
    status: SiteLinkStatus,
    expiresAt: z.iso.datetime(),
    mark: SiteLinkMark,
    device: SiteLinkDevice,
    venue: z.object({ id: z.uuid(), name: z.string() }).strict(),
    /** Все заведения сайта — «Kefir, ThaiNuki». */
    venues: z.array(z.string()),
  })
  .strict()
export type SiteLinkPeek = z.infer<typeof SiteLinkPeek>

/** Тело `POST /guest/site-link/confirm` и `/decline`. */
export const SiteLinkCodeInput = z.object({ code: SiteLinkCode }).strict()
export type SiteLinkCodeInput = z.infer<typeof SiteLinkCodeInput>

export const SiteLinkConfirmed = z
  .object({
    status: z.literal('CONFIRMED'),
    device: SiteLinkDevice,
    /** Баланс карты в этом заведении, минорные единицы. */
    points: z.number().int(),
    venue: z.object({ id: z.uuid(), name: z.string() }).strict(),
    /** Куда вернуть гостя, оформляющего с этого же телефона, — сайт заведения. null — адреса нет. */
    returnUrl: z.url().nullable(),
  })
  .strict()
export type SiteLinkConfirmed = z.infer<typeof SiteLinkConfirmed>

/** Параметр Telegram для заявки: `l_<code>`. */
export const SITE_LINK_START_PREFIX = 'l_'

export function encodeSiteLinkStart(code: string): string {
  return `${SITE_LINK_START_PREFIX}${code}`
}

/** `l_<code>` → code; любое другое — null. */
export function decodeSiteLinkStart(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.startsWith(SITE_LINK_START_PREFIX)) return null
  const code = value.slice(SITE_LINK_START_PREFIX.length)
  return SiteLinkCode.safeParse(code).success ? code : null
}

/** Код из адреса страницы гостя: `/l/<code>` или `?link=<code>` (программа: `positive-loyalty://open?link=`). */
export function siteLinkCodeFromUrl(raw: string): string | null {
  let url: URL
  try {
    url = new URL(raw, 'https://x.invalid')
  } catch {
    return null
  }
  const fromPath = /^\/l\/([A-Za-z0-9_-]{22})\/?$/.exec(url.pathname)?.[1] ?? null
  const candidate = fromPath ?? url.searchParams.get('link')
  if (candidate === null)
    return decodeSiteLinkStart(url.searchParams.get('startapp') ?? url.searchParams.get('start'))
  return SiteLinkCode.safeParse(candidate).success ? candidate : null
}
