import {
  PartnerProgress,
  VenueFriends,
  VenueList,
  VenuePage,
  AcceptReferralResult,
  ClaimedPromoCertificate,
  GuestMe,
  GuestMessageView,
  GuestPointsIntent,
  GuestCatalog,
  GuestOrders,
  GuestHistory,
  GuestLogins,
  GuestNews,
  GuestNewsSeen,
  GuestPartner,
  GuestCardCodeResult,
  GuestQrToken,
  GuestReferral,
  GuestReferralDetail,
  GuestReferralEarnings,
  InvitePreviewDetail,
  GuestReview,
  GuestReviews,
  GuestSavings,
  GuestVisitCardResult,
  GuestVenueDirectory,
  GuestWallet,
  JoinVenueResult,
  PartnerClaimResult,
  PromoCertificateList,
} from '@positive/contracts'
import type {
  CreateGuestMessageInput,
  CreateReviewInput,
  GuestHistoryGroup,
  GuestNewsSeenInput,
  PointsIntent,
  UpdateGuestProfileInput,
} from '@positive/contracts'
import type { z, ZodType } from 'zod'

import { ApiError, apiRequest, isStaleApiRejection } from '../../shared/api/api-client'

/**
 * Источник данных карты.
 *
 * Отдельный модуль, а не функции внутри `hooks.ts`, ровно по одной причине:
 * тест должен уметь подменить запрос (отказ сети, вечная загрузка), не трогая
 * ни адресную строку, ни разметку экрана.
 */

type AuthGet = <T>(path: string, schema: ZodType<T>) => Promise<T>

type AuthPost = <T>(path: string, body: unknown, schema: ZodType<T>) => Promise<T>

type AuthPut = AuthPost

/**
 * Кошелёк: баллы по всем заведениям острова (docs/02, раздел 2.1).
 *
 * `detail=1` — адрес «Заказать» и пометка подарков соседей. API старше карты параметр
 * не читает и отдаёт прежний ответ: новые поля в схеме необязательны, повтор не нужен.
 */
export function fetchWallet(authGet: AuthGet): Promise<GuestWallet> {
  // detail=2: с обещанными приветственными (welcomePending), detail=1 их не отдаёт.
  // partner=1: блогер ли гость. Отдельно от detail — его просят и сборки до 173, а поля не знают.
  // shared=1: у каких заведений баллы общие. intent=1: «Коплю / Трачу». visits=1: «5 из 9».
  return authGet(
    '/guest/wallet?detail=2&partner=1&offers=1&shared=1&intent=1&visits=1',
    GuestWallet,
  )
}

/** Токен для показа на кассе. Живёт пять минут — обновляется по таймеру. */
export function fetchQrToken(authGet: AuthGet): Promise<GuestQrToken> {
  return authGet('/guest/qr-token', GuestQrToken)
}

/** Шесть цифр под QR — для кассы без сканера. */
export function fetchCardCode(authGet: AuthGet): Promise<GuestCardCodeResult> {
  return authGet('/guest/card-code', GuestCardCodeResult)
}

/**
 * Ответ `referral?detail=1`, как его читает карта: `earned` необязателен. API старше
 * карты `detail` не знает и отдаёт прежний ответ без `earned` — плитка тогда молчит
 * о сумме, а не падает и не показывает уверенный ноль.
 * Убрать (взять `GuestReferralDetail`), когда API без `earned` не останется нигде.
 */
export const GuestReferralView = GuestReferral.extend({
  earned: GuestReferralDetail.shape.earned.optional(),
})

export type GuestReferralView = z.infer<typeof GuestReferralView>

/** Код приглашения, счётчики друзей и «заработано на друзьях» (docs/02, раздел 2.5). */
export function fetchReferral(authGet: AuthGet, tenantId: string): Promise<GuestReferralView> {
  return authGet(
    `/guest/venues/${encodeURIComponent(tenantId)}/referral?detail=1`,
    GuestReferralView,
  )
}

/**
 * Куда зовёт ссылка, кто зовёт и что получит новый гость — до входа, без токена
 * (круг 3, В1). `code` — код приглашения; null — ссылка источника (табличка).
 */
export function fetchInvitePreview(
  tenantId: string,
  code: string | null,
): Promise<InvitePreviewDetail> {
  const query = `?detail=1${code === null ? '' : `&ref=${encodeURIComponent(code)}`}`
  return apiRequest(
    `/guest/venues/${encodeURIComponent(tenantId)}/invite-preview${query}`,
    InvitePreviewDetail,
  )
}

/** Вывеска, рейтинг, ставки гостя и лестница статусов (docs/02, раздел 2.16). */
export function fetchVenuePage(authGet: AuthGet, tenantId: string): Promise<VenuePage> {
  return authGet(`/guest/venues/${encodeURIComponent(tenantId)}/page`, VenuePage)
}

/** Карточка посещений (docs/02, раздел 3.13). Сервер без неё отвечает 404. */
export function fetchVisitCard(authGet: AuthGet, tenantId: string): Promise<GuestVisitCardResult> {
  return authGet(`/guest/venues/${encodeURIComponent(tenantId)}/visit-card`, GuestVisitCardResult)
}

/** Выгода от приглашения и сколько принёс каждый круг друзей. */
export function fetchVenueFriends(authGet: AuthGet, tenantId: string): Promise<VenueFriends> {
  return authGet(`/guest/venues/${encodeURIComponent(tenantId)}/friends`, VenueFriends)
}

/** Полоса «12 из 15 новых гостей». Сервер без неё отвечает 404. */
export function fetchPartnerProgress(authGet: AuthGet): Promise<PartnerProgress> {
  return authGet('/guest/partner-progress', PartnerProgress)
}

/** «Заработано на друзьях»: сумма, к выплате, друзья (docs/02, раздел 5.6.9). */
export function fetchReferralEarnings(
  authGet: AuthGet,
  tenantId: string,
): Promise<GuestReferralEarnings> {
  return authGet(
    `/guest/venues/${encodeURIComponent(tenantId)}/referral/earnings`,
    GuestReferralEarnings,
  )
}

/** Стать гостем заведения по приглашению друга. */
export function acceptReferral(
  authPost: AuthPost,
  tenantId: string,
  code: string,
): Promise<AcceptReferralResult> {
  return authPost(
    `/guest/venues/${encodeURIComponent(tenantId)}/referral/accept`,
    { code },
    AcceptReferralResult,
  )
}

/**
 * Стать гостем заведения по ссылке источника: табличка, Instagram (docs/02, раздел 2.6).
 * Без кода — кнопкой «Вступить» в списке заведений (раздел 2.4).
 */
/** Стать партнёром по одноразовому приглашению (docs/02, раздел 2.15). */
export function claimPartner(
  authPost: AuthPost,
  tenantId: string,
  token: string,
): Promise<PartnerClaimResult> {
  return authPost(
    `/guest/venues/${encodeURIComponent(tenantId)}/partner/claim`,
    { token },
    PartnerClaimResult,
  )
}

/** «Я партнёр»: промокод, ссылка, гости и деньги блогера. */
export function fetchGuestPartner(authGet: AuthGet, tenantId: string): Promise<GuestPartner> {
  return authGet(`/guest/venues/${encodeURIComponent(tenantId)}/partner`, GuestPartner)
}

export function joinVenue(
  authPost: AuthPost,
  tenantId: string,
  channel?: string,
): Promise<JoinVenueResult> {
  return authPost(
    `/guest/venues/${encodeURIComponent(tenantId)}/join`,
    { channel },
    JoinVenueResult,
  )
}

/** Заведения, в которые можно вступить из приложения (docs/02, раздел 2.4). */
export function fetchVenueDirectory(authGet: AuthGet): Promise<GuestVenueDirectory> {
  // detail=2 — адрес «Заказать» и вид заведения; detail=1 вида не отдаёт (APK 151).
  return authGet('/guest/venues?detail=2', GuestVenueDirectory)
}

const NO_BRAND = { color: null, logo: null, cover: null }

/**
 * Вкладка «Заведения»: вывеска, категория, точка, рейтинг, баллы и акция (раздел 2.18).
 * Сервер старше карты адреса не знает — показываем прежний список без них.
 */
export async function fetchVenueList(authGet: AuthGet): Promise<VenueList> {
  try {
    return await authGet('/guest/venue-list', VenueList)
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) {
      throw error
    }
    const { items } = await fetchVenueDirectory(authGet)
    return {
      items: items.map((venue) => ({
        tenantId: venue.tenantId,
        brandName: venue.brandName,
        brand: NO_BRAND,
        vertical: venue.vertical ?? 'OTHER',
        category: null,
        address: venue.address,
        point: null,
        mode: venue.mode,
        earnRate: venue.earnRate,
        welcome: venue.welcome,
        orderUrl: venue.orderUrl ?? null,
        rating: null,
        // Участник, а сколько баллов — старый ответ не говорит: ноль на карточке не пишем.
        points: venue.joined ? 0 : null,
        offer: null,
      })),
    }
  }
}

/** Профиль гостя: здесь нужен ради дня рождения (docs/02, раздел 2.7). */
export function fetchMe(authGet: AuthGet): Promise<GuestMe> {
  return authGet('/guest/me', GuestMe)
}

/** Указать день рождения — один раз. */
export function saveBirthday(authPut: AuthPut, date: string): Promise<GuestMe> {
  return authPut('/guest/me/birthday', { date }, GuestMe)
}

/** «Коплю / Трачу»: кассир увидит выбор, когда прочтёт код. docs/02, раздел 2.12.1. */
export function savePointsIntent(
  authPut: AuthPut,
  intent: PointsIntent,
): Promise<GuestPointsIntent> {
  return authPut('/guest/me/points-intent', { intent }, GuestPointsIntent)
}

/** Визиты, которые можно оценить, и свои отзывы с ответами (docs/02, раздел 2.8). */
export function fetchReviews(authGet: AuthGet): Promise<GuestReviews> {
  return authGet('/guest/reviews', GuestReviews)
}

/** Оценить визит. */
export function createReview(authPost: AuthPost, input: CreateReviewInput): Promise<GuestReview> {
  return authPost('/guest/reviews', input, GuestReview)
}

/** Новости заведений гостя — одна лента на все (docs/02, раздел 2.9). */
export function fetchNews(authGet: AuthGet): Promise<GuestNews> {
  return authGet('/guest/news', GuestNews)
}

/** Что можно взять за баллы (docs/02, раздел 2.13). */
export function fetchGuestCatalog(authGet: AuthGet): Promise<GuestCatalog> {
  return authGet('/guest/catalog', GuestCatalog)
}

/** Промо-сертификаты, которые гость может забрать сам (docs/02, раздел 5.11). */
export function fetchPromos(authGet: AuthGet): Promise<PromoCertificateList> {
  return authGet('/guest/promo', PromoCertificateList)
}

/** Забрать промо-сертификат — промокод ляжет в кошелёк. */
export function claimPromo(authPost: AuthPost, offerId: string): Promise<ClaimedPromoCertificate> {
  return authPost(`/guest/promo/${encodeURIComponent(offerId)}/claim`, {}, ClaimedPromoCertificate)
}

/** Имя и язык гостя (docs/02, раздел 2.12). */
export function saveProfile(authPut: AuthPut, input: UpdateGuestProfileInput): Promise<GuestMe> {
  return authPut('/guest/me', input, GuestMe)
}

/**
 * История начислений и списаний (docs/02, раздел 2.11).
 *
 * Страницами: карта показывает первые двадцать, дальше — «показать ещё».
 * Тянуть всю историю разом значит заставить телефон у стойки ждать ради строк,
 * до которых гость обычно не доходит.
 */
/** API ответил, что `detail` не знает, — дальше не спрашиваем до перезагрузки. */
let historyDetailUnsupported = false

/** Фильтр экрана «История операций»: заведение и группа. Пусто — вся история. */
export interface HistoryFilter {
  readonly tenantId?: string
  readonly group?: GuestHistoryGroup
}

export const fetchOrders = (authGet: AuthGet, offset: number): Promise<GuestOrders> =>
  authGet(`/guest/orders?offset=${String(offset)}`, GuestOrders)

export async function fetchHistory(
  authGet: AuthGet,
  offset: number,
  filter: HistoryFilter = {},
): Promise<GuestHistory> {
  const params = new URLSearchParams({ offset: String(offset) })
  if (filter.tenantId !== undefined) {
    params.set('tenantId', filter.tenantId)
  }
  if (filter.group !== undefined) {
    params.set('group', filter.group)
  }
  const path = `/guest/history?${params.toString()}`
  if (historyDetailUnsupported) {
    return authGet(path, GuestHistory)
  }
  try {
    return await authGet(`${path}&detail=1`, GuestHistory)
  } catch (error) {
    // API старше фронта (выложили не по порядку или откатили) не знает `detail`
    // и отбивает строгой схемой — тогда история по-старому, с подписями по типу.
    // Убрать, когда API без `detail` не останется нигде.
    if (isStaleApiRejection(error)) {
      historyDetailUnsupported = true
      return authGet(path, GuestHistory)
    }
    throw error
  }
}

/** Способы входа гостя — «Профиль → Способы входа». */
export function fetchLogins(authGet: AuthGet): Promise<GuestLogins> {
  return authGet('/guest/logins', GuestLogins)
}

/** «Сэкономили за всё время»: оплаты баллами во всех заведениях (docs/02, раздел 2.1). */
export function fetchSavings(authGet: AuthGet): Promise<GuestSavings> {
  return authGet('/guest/savings', GuestSavings)
}

/** Написать заведению: жалоба или предложение. */
export function createMessage(
  authPost: AuthPost,
  input: CreateGuestMessageInput,
): Promise<GuestMessageView> {
  return authPost('/guest/messages', input, GuestMessageView)
}

/** Отметить показанные новости увиденными — пачкой, одним запросом. */
export function markNewsSeen(
  authPost: AuthPost,
  input: GuestNewsSeenInput,
): Promise<GuestNewsSeen> {
  return authPost('/guest/news/seen', input, GuestNewsSeen)
}
