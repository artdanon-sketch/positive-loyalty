import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { QueryClient, UseMutationResult, UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  PartnerProgress,
  VenueFriends,
  VenueList,
  AcceptReferralResult,
  CreateGuestMessageInput,
  GuestMe,
  GuestMessageView,
  GuestCatalog,
  GuestHistory,
  GuestOrders,
  GuestOrderView,
  GuestLogins,
  GuestSavings,
  GuestNews,
  GuestNewsSeen,
  GuestNewsSeenInput,
  GuestPartner,
  GuestPointsIntent,
  PointsIntent,
  UpdateGuestProfileInput,
  GuestCardCodeResult,
  GuestQrToken,
  CreateReviewInput,
  GuestReferralEarnings,
  InvitePreviewDetail,
  GuestReview,
  GuestReviews,
  GuestVenueDirectory,
  GuestVisitCard,
  GuestWallet,
  JoinVenueResult,
  WalletMembership,
  ClaimedPromoCertificate,
  PromoCertificateList,
} from '@positive/contracts'
import { VenuePage } from '@positive/contracts'

import type { PendingInvite } from '../../shared/invite/pending-invite'
import { useLocale } from '../../shared/i18n/i18n-context'
import { localName } from '../../shared/i18n/local-name'
import { lastCardKeeper } from '../../shared/errors/last-card'
import { useSession } from '../../shared/session/session-context'
import {
  acceptReferral,
  claimPartner,
  claimPromo,
  createMessage,
  createReview,
  fetchMe,
  fetchGuestCatalog,
  fetchGuestPartner,
  fetchHistory,
  fetchOrders,
  fetchLogins,
  fetchSavings,
  fetchVisitCard,
  fetchNews,
  fetchPromos,
  fetchCardCode,
  fetchQrToken,
  fetchReferral,
  type GuestReferralView,
  fetchInvitePreview,
  fetchReferralEarnings,
  fetchReviews,
  fetchVenueDirectory,
  fetchVenueList,
  fetchPartnerProgress,
  fetchVenueFriends,
  fetchVenuePage,
  fetchWallet,
  joinVenue,
  markNewsSeen,
  saveBirthday,
  savePointsIntent,
  saveProfile,
} from './card-api'
import type { HistoryFilter } from './card-api'
import { DIALOGS_QUERY_KEY } from '../messages/hooks'
import {
  forgetSelectedVenue,
  onVenueOpened,
  readSelectedVenue,
  rememberSelectedVenue,
} from '../../shared/venue/selected-venue'
import { isActiveOrder } from '../orders/order-status'
import { rememberVenues } from './venue-tone'

export const WALLET_QUERY_KEY = ['guest', 'wallet'] as const
const POINTS_INTENT_KEY = ['guest', 'points-intent'] as const
/** Что сервер знает точно: к этому и возвращаемся, если нажатия не сохранились. */
const SAVED_INTENT_KEY = ['guest', 'points-intent', 'saved'] as const
export const QR_QUERY_KEY = ['guest', 'qr'] as const
export const CARD_CODE_QUERY_KEY = ['guest', 'card-code'] as const
export const ME_QUERY_KEY = ['guest', 'me'] as const
export const REVIEWS_QUERY_KEY = ['guest', 'reviews'] as const
export const NEWS_QUERY_KEY = ['guest', 'news'] as const
export const HISTORY_QUERY_KEY = ['guest', 'history'] as const
export const ORDERS_QUERY_KEY = ['guest', 'orders'] as const
export const PROMO_QUERY_KEY = ['guest', 'promo'] as const
export const CATALOG_QUERY_KEY = ['guest', 'catalog'] as const
export const DIRECTORY_QUERY_KEY = ['guest', 'venues'] as const
export const SAVINGS_QUERY_KEY = ['guest', 'savings'] as const
export const LOGINS_QUERY_KEY = ['guest', 'logins'] as const

/**
 * Как часто открытая карта перечитывает баллы. Гость у стойки ждёт баллы за
 * только что оплаченный чек — полминуты он подождёт, а дольше начнёт обновлять
 * страницу. Скрытая вкладка не опрашивает (так TanStack Query делает по умолчанию).
 */
export const WALLET_REFRESH_MS = 30_000

/** Как часто перечитывается показанный код карты. */
const CARD_CODE_REFRESH_MS = 20_000

/**
 * Кошелёк. Состояние экрана — производная от состояния запроса:
 * `isPending` → загрузка, `isError` → ошибка, иначе данные.
 *
 * СВЕЖЕСТЬ (круг 1, В2). Раньше кошелёк читался один раз: после покупки карта
 * показывала старый баланс, пока гость не перезайдёт. Теперь — опрос, пока карта
 * на экране, и сразу при возврате на вкладку. Изменился баланс — перечитываются
 * история и «За баллы» (круг 2, В1): иначе цифра и строки под ней расходятся, а
 * награда висит «пока не хватает» при уже хватающем балансе.
 */
export function useWallet(): UseQueryResult<GuestWallet, Error> {
  const { authGet, session } = useSession()
  const queryClient = useQueryClient()

  const wallet = useQuery({
    queryKey: WALLET_QUERY_KEY,
    queryFn: async () => {
      const keep = lastCardKeeper()
      const fresh = await fetchWallet(authGet)
      rememberVenues(fresh.memberships.map((membership) => membership.tenantId))
      keep.wallet(fresh)
      return fresh
    },
    enabled: session !== null,
    refetchInterval: WALLET_REFRESH_MS,
    // Кошелёк дорогой (день рождения, сгорание, подарки) — сразу после опроса
    // возврат на вкладку его не повторяет.
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })

  const total = wallet.data?.totalPoints
  const seen = useRef(total)
  useEffect(() => {
    if (seen.current !== undefined && total !== undefined && seen.current !== total) {
      // Только первые страницы (offset 0): новая запись встаёт сверху, старые страницы
      // не меняются, а перечитывать каждую загруженную — k запросов на каждое изменение.
      void queryClient.invalidateQueries({ queryKey: [...HISTORY_QUERY_KEY, 0] })
      void queryClient.invalidateQueries({ queryKey: CATALOG_QUERY_KEY })
    }
    seen.current = total
  }, [total, queryClient])

  // Ставки и лестница — другим ответом. Сменились визиты или статус (в заведении со скидкой
  // сумма баллов при этом прежняя) — спрашиваем их заново, иначе «★ Золото» стояло бы
  // рядом с процентом прошлого статуса.
  const standing = JSON.stringify(
    wallet.data?.memberships.map((m) => [m.points, m.visitsTotal, m.tier, m.nextTier]),
  )
  const known = useRef<string | undefined>(standing)
  useEffect(() => {
    if (known.current !== undefined && standing !== known.current) {
      void queryClient.invalidateQueries({ queryKey: PAGE_KEY })
    }
    known.current = standing
  }, [standing, queryClient])

  return wallet
}

/**
 * Токен для кассы. Обновляется за полминуты до истечения: показать кассиру
 * просроченный код — значит заставить гостя тыкать «обновить» у стойки.
 */
export function useQrToken(enabled = true): UseQueryResult<GuestQrToken, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: QR_QUERY_KEY,
    queryFn: () => fetchQrToken(authGet),
    enabled: enabled && session !== null,
    refetchInterval: (query) => {
      const ttl = query.state.data?.expiresIn
      return ttl === undefined ? false : Math.max(30, ttl - 30) * 1000
    },
    // Экран карты открыт у кассы — свежесть кода важнее экономии запросов.
    staleTime: 0,
  })
}

/**
 * Шесть цифр — в QR и под ним. С 16.12.2026 код на самой карте, а не по кнопке (макет 3,
 * утвердил владелец). Отдельный запрос, а не поле токена (см. `GuestCardCodeResult`).
 */
export function useCardCode(
  enabled: boolean,
): UseQueryResult<GuestCardCodeResult, Error> & { readonly expired: boolean } {
  const { authGet, session } = useSession()

  const code = useQuery({
    queryKey: CARD_CODE_QUERY_KEY,
    queryFn: async () => {
      const keep = lastCardKeeper()
      const fresh = await fetchCardCode(authGet)
      keep.code(fresh.code, fresh.expiresIn)
      return fresh
    },
    enabled: enabled && session !== null,
    // Часто, а не за полминуты до конца: код гаснет, как только касса нашла гостя
    // (её повторное «Найти» он ещё выдержит, чужая касса — уже нет), и после
    // перезапуска API. Мёртвые цифры на экране — не дольше 20 секунд (круг 2, В7);
    // запрос дешёвый — код лежит в памяти API.
    refetchInterval: CARD_CODE_REFRESH_MS,
    // Разблокировал телефон у стойки — код сразу живой, а не через двадцать секунд.
    refetchOnWindowFocus: true,
    staleTime: 0,
  })

  // Связь пропала — новых цифр нет, а прежние касса уже не примет. Часы телефона тут
  // не сверяем с сервером: считаем от минуты, когда пришёл ответ.
  const until = code.data === undefined ? null : code.dataUpdatedAt + code.data.expiresIn * 1_000
  const [dead, setDead] = useState<number | null>(null)
  useEffect(() => {
    if (until === null) {
      return
    }
    const timer = window.setTimeout(setDead, Math.max(0, until - Date.now()), until)
    return () => {
      window.clearTimeout(timer)
    }
  }, [until])

  return { ...code, expired: until !== null && dead === until }
}

/**
 * Код приглашения и «заработано на друзьях» — на экране «Друзья», для открытого заведения,
 * а не на главной: сервер заводит код при первом запросе, и заводить его каждому гостю
 * незачем (ревью вида A+C). Свежесть в пределах минут
 * не важна — переключение между заведениями не повторяет запрос.
 */
export function useReferral(
  tenantId: string,
  enabled: boolean,
): UseQueryResult<GuestReferralView, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ['guest', 'referral', tenantId],
    queryFn: () => fetchReferral(authGet, tenantId),
    enabled: enabled && session !== null,
    staleTime: 5 * 60_000,
  })
}

/** «Заработано на друзьях» — вместе с кодом приглашения, по нажатию. */
export function useReferralEarnings(
  tenantId: string,
  enabled: boolean,
): UseQueryResult<GuestReferralEarnings, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ['guest', 'referral-earnings', tenantId],
    queryFn: () => fetchReferralEarnings(authGet, tenantId),
    enabled: enabled && session !== null,
  })
}

const PAGE_KEY = ['guest', 'venue-page'] as const
const PAGE_STORE = 'positive.guest.page.'

/**
 * Лицо заведения с прошлого раза — чтобы шапка не мигала чужим цветом при каждом открытии и
 * не пропадала без связи. ТОЛЬКО ВЫВЕСКА: ставки и статус у каждого гостя свои, а телефон
 * бывает один на двоих.
 */
function storedFace(tenantId: string): VenuePage | undefined {
  try {
    return VenuePage.parse(JSON.parse(window.localStorage.getItem(PAGE_STORE + tenantId) ?? ''))
  } catch {
    return undefined
  }
}

function storeFace(page: VenuePage): void {
  const face: VenuePage = {
    ...page,
    earnRate: 0,
    redeemRate: 0,
    friendReward: 'POINTS',
    welcome: null,
    progress: null,
    tiers: [],
  }
  try {
    window.localStorage.setItem(PAGE_STORE + page.tenantId, JSON.stringify(face))
  } catch {
    // Память закрыта или полна — в следующий раз шапка придёт с сервера.
  }
}

/**
 * Лицо заведения, рейтинг, ставки гостя и статусы. Нет ответа — главная живёт без них:
 * баллы и код приходят отдельно. `face` — ответ или, пока его нет, запомненная вывеска.
 */
export function useVenuePage(
  tenantId: string | null,
): UseQueryResult<VenuePage, Error> & { readonly face: VenuePage | undefined } {
  const { authGet, session } = useSession()
  const [stored] = useState(() => (tenantId === null ? undefined : storedFace(tenantId)))

  const page = useQuery({
    queryKey: [...PAGE_KEY, tenantId],
    queryFn: async () => {
      if (tenantId === null) {
        throw new Error('нет заведения')
      }
      const fresh = await fetchVenuePage(authGet, tenantId)
      storeFace(fresh)
      return fresh
    },
    enabled: session !== null && tenantId !== null,
    staleTime: 5 * 60_000,
  })

  return { ...page, face: page.data ?? stored }
}

/**
 * Карточка посещений заведения; null — её здесь нет или сервер старше. Живая, пока есть:
 * мастер ставит отметку, а гость смотрит в телефон.
 */
export function useVisitCard(tenantId: string): GuestVisitCard | null {
  const { authGet, session } = useSession()

  return (
    useQuery({
      queryKey: ['guest', 'visit-card', tenantId],
      queryFn: () => fetchVisitCard(authGet, tenantId),
      enabled: session !== null,
      retry: false,
      refetchInterval: (query) => (query.state.data?.card == null ? false : WALLET_REFRESH_MS),
    }).data?.card ?? null
  )
}

/** «Друзья» выбранного заведения. Код приглашения этот запрос не заводит. */
export function useVenueFriends(tenantId: string): UseQueryResult<VenueFriends, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ['guest', 'venue-friends', tenantId],
    queryFn: () => fetchVenueFriends(authGet, tenantId),
    enabled: session !== null,
  })
}

/** Дорога к денежному партнёрству; undefined — сервер её ещё не знает, полосы нет. */
export function usePartnerProgress(): PartnerProgress | undefined {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ['guest', 'partner-progress'],
    queryFn: () => fetchPartnerProgress(authGet),
    enabled: session !== null,
    retry: false,
    staleTime: 5 * 60_000,
  }).data
}

/** «Я партнёр» — только когда кошелёк сказал, что гость здесь блогер. */
export function useGuestPartner(
  tenantId: string,
  enabled: boolean,
): UseQueryResult<GuestPartner, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ['guest', 'partner', tenantId],
    queryFn: () => fetchGuestPartner(authGet, tenantId),
    enabled: enabled && session !== null,
  })
}

/** Ответ на ссылку; у приглашения блогера — ещё его промокод. */
export type ClaimOutcome = (AcceptReferralResult | JoinVenueResult) & {
  readonly promoCode?: string
}

/**
 * Принять ссылку, открытую до входа: приглашение друга, ссылку источника или
 * приглашение блогеру. После — кошелёк перечитывается: в нём новое заведение.
 */
export function useClaimInvite(): UseMutationResult<ClaimOutcome, Error, PendingInvite> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (invite): Promise<ClaimOutcome> => {
      if (invite.kind === 'partner') {
        const claimed = await claimPartner(authPost, invite.tenantId, invite.code)
        return { ...claimed, joined: true }
      }

      return invite.kind === 'channel'
        ? joinVenue(authPost, invite.tenantId, invite.code)
        : acceptReferral(authPost, invite.tenantId, invite.code)
    },
    onSuccess: async () => {
      // Ссылка принимается, пока летит самый первый запрос кошелька. Пока данных нет,
      // invalidate к нему только присоединяется — и гость видел бы ответ «до
      // вступления», без нового заведения, до следующего опроса (стенд 16.12.2026).
      await queryClient.cancelQueries({ queryKey: WALLET_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
    },
  })
}

/**
 * Что обещает ссылка: заведение, кто зовёт, приветственный подарок (круг 3, В1).
 * Нужна и на входе (до токена), и в ответе «вы вступили» — запрос один и публичный.
 */
export function useInvitePreview(
  invite: PendingInvite | null,
): UseQueryResult<InvitePreviewDetail, Error> {
  return useQuery({
    queryKey: ['guest', 'invite-preview', invite?.tenantId, invite?.code, invite?.kind],
    queryFn: () =>
      invite === null
        ? Promise.reject(new Error('нет приглашения'))
        : fetchInvitePreview(invite.tenantId, invite.kind === 'referral' ? invite.code : null),
    enabled: invite !== null,
    retry: false,
    staleTime: 5 * 60_000,
    // Без сети — сразу обычный вход, а не вечно пустая шапка; появится — спросим снова.
    networkMode: 'always',
    refetchOnReconnect: true,
  })
}

/** Профиль гостя — ради вопроса о дне рождения. */
export function useMe(): UseQueryResult<GuestMe, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => fetchMe(authGet),
    enabled: session !== null,
  })
}

/**
 * Сохранить день рождения. Кошелёк перечитывается: если праздник уже в окне,
 * сервер выдаст подарок при следующем открытии кошелька — то есть прямо сейчас.
 */
export function useSaveBirthday(): UseMutationResult<GuestMe, Error, string> {
  const { authPut } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (date) => saveBirthday(authPut, date),
    onSuccess: (me) => {
      queryClient.setQueryData(ME_QUERY_KEY, me)
      void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
    },
  })
}

const showIntent = (queryClient: QueryClient, pointsIntent: PointsIntent | null): void => {
  queryClient.setQueryData<GuestWallet>(WALLET_QUERY_KEY, (wallet) =>
    wallet === undefined ? wallet : { ...wallet, pointsIntent },
  )
}

/**
 * «Коплю / Трачу». Кнопка переключается сразу: гость стоит у кассы и ждать не будет.
 * Не сохранилось — возвращаем то, что знает сервер: иначе гость видел бы «Трачу», а кассир нет.
 *
 * `scope` — нажатия уходят по очереди, и последним на сервере остаётся последнее.
 */
export function useSavePointsIntent(): UseMutationResult<GuestPointsIntent, Error, PointsIntent> {
  const { authPut } = useSession()
  const queryClient = useQueryClient()
  const isLast = (): boolean => queryClient.isMutating({ mutationKey: POINTS_INTENT_KEY }) === 1

  return useMutation({
    mutationKey: POINTS_INTENT_KEY,
    scope: { id: 'points-intent' },
    // Без сети обязана упасть, а не ждать её молча: у кассы выбора ещё нет.
    networkMode: 'always',
    mutationFn: (intent) => savePointsIntent(authPut, intent),
    onMutate: async (intent) => {
      await queryClient.cancelQueries({ queryKey: WALLET_QUERY_KEY })
      // Впереди в очереди никого — на карте сейчас то, что знает сервер.
      if (isLast()) {
        const known = queryClient.getQueryData<GuestWallet>(WALLET_QUERY_KEY)?.pointsIntent
        queryClient.setQueryData<PointsIntent | null>(SAVED_INTENT_KEY, known ?? null)
      }
      showIntent(queryClient, intent)
    },
    onSuccess: ({ intent }) => {
      queryClient.setQueryData<PointsIntent | null>(SAVED_INTENT_KEY, intent)
    },
    onError: () => {
      // Не последнее нажатие — на карте уже следующий выбор, его и ждём.
      if (isLast()) {
        showIntent(queryClient, queryClient.getQueryData(SAVED_INTENT_KEY) ?? null)
      }
    },
    onSettled: () => {
      // Есть ещё нажатие в очереди — перечитает оно: иначе кнопка мигнула бы обратно.
      if (isLast()) {
        void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
      }
    },
  })
}

/** «Оцените визит» и ответы заведений — один запрос на оба блока. */
export function useGuestReviews(): UseQueryResult<GuestReviews, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: REVIEWS_QUERY_KEY,
    queryFn: () => fetchReviews(authGet),
    enabled: session !== null,
  })
}

/** Оценить визит. После — отзывы перечитываются: визит уходит из «оцените», ответ — в список. */
export function useCreateReview(): UseMutationResult<GuestReview, Error, CreateReviewInput> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input) => createReview(authPost, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: REVIEWS_QUERY_KEY })
    },
  })
}

/** Жалоба или предложение. Переписки перечитываются: обращение — сообщение в одной из них. */
export function useCreateGuestMessage(): UseMutationResult<
  GuestMessageView,
  Error,
  CreateGuestMessageInput
> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input) => createMessage(authPost, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: DIALOGS_QUERY_KEY })
    },
  })
}

/**
 * Отметка «увидел». Ответ не нужен никому на экране: гость просмотров не видит,
 * и неудача отметки не должна ломать ленту — поэтому без invalidate и без ошибок наружу.
 */
export function useMarkNewsSeen(): UseMutationResult<GuestNewsSeen, Error, GuestNewsSeenInput> {
  const { authPost } = useSession()

  return useMutation({
    mutationFn: (input) => markNewsSeen(authPost, input),
  })
}

/** Новости заведений. Свежесть в пределах минут не важна — лента не перечитывается сама. */
export function useGuestNews(): UseQueryResult<GuestNews, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: NEWS_QUERY_KEY,
    queryFn: () => fetchNews(authGet),
    enabled: session !== null,
  })
}

/**
 * История операций. Страница задаётся снаружи: «показать ещё» — это состояние
 * экрана, а не запроса, и запрос о нём знать не обязан.
 */
export function useHistory(
  offset: number,
  filter: HistoryFilter = {},
): UseQueryResult<GuestHistory, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: [...HISTORY_QUERY_KEY, offset, filter.tenantId ?? '', filter.group ?? ''],
    queryFn: () => fetchHistory(authGet, offset, filter),
    enabled: session !== null,
  })
}

/** Заказ в работе меняется каждые несколько минут — гость смотрит на экран и ждёт. */
const ORDERS_ACTIVE_REFRESH_MS = 15_000

/** Заказы с сайтов заведений. Пока хоть один в работе — перечитываем сами. */
export function useOrders(offset = 0): UseQueryResult<GuestOrders, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: [...ORDERS_QUERY_KEY, offset],
    queryFn: () => fetchOrders(authGet, offset),
    enabled: session !== null,
    refetchInterval: ({ state }) =>
      state.data?.items.some(isActiveOrder) === true ? ORDERS_ACTIVE_REFRESH_MS : false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })
}

/**
 * Есть ли у гостя хоть один заказ. Заказы присылает сайт заведения, и пока он этого не
 * делает, «Мои заказы» говорили бы «заказов нет» тому, кто только что заказал, — поэтому
 * до первого заказа раздел не показываем и новостей о заказах не обещаем.
 */
export const useHasOrders = (): boolean => (useOrders().data?.items.length ?? 0) > 0

/** Заказы в работе — для главной и значка в профиле. Ошибка или старый API — пусто. */
export const useActiveOrders = (): GuestOrderView[] =>
  useOrders().data?.items.filter(isActiveOrder) ?? []

/** Способы входа: меняются, только когда гость привяжет аккаунт, — без опроса. */
export function useLogins(): UseQueryResult<GuestLogins, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: LOGINS_QUERY_KEY,
    queryFn: () => fetchLogins(authGet),
    enabled: session !== null,
    staleTime: 5 * 60_000,
  })
}

/**
 * «Сэкономили за всё время». Цифра меняется только с оплатой баллами — опрашивать
 * незачем; после покупки её обновит перезапуск или возврат на экран через минуту.
 */
export function useSavings(): UseQueryResult<GuestSavings, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: SAVINGS_QUERY_KEY,
    queryFn: () => fetchSavings(authGet),
    enabled: session !== null,
    staleTime: 60_000,
  })
}

/**
 * Сохранить имя и язык.
 *
 * Ответ кладём в кэш сразу: профиль — это ровно то, что вернул сервер,
 * и второй запрос за тем же ничего не уточнит.
 */
export function useSaveProfile(): UseMutationResult<GuestMe, Error, UpdateGuestProfileInput> {
  const { authPut } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input) => saveProfile(authPut, input),
    onSuccess: (me) => {
      queryClient.setQueryData(ME_QUERY_KEY, me)
    },
  })
}

/** Список заведений, в которые можно вступить из приложения (docs/02, раздел 2.4). */
export function useVenueDirectory(enabled = true): UseQueryResult<GuestVenueDirectory, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: DIRECTORY_QUERY_KEY,
    queryFn: async () => {
      const directory = await fetchVenueDirectory(authGet)
      rememberVenues(directory.items.filter((venue) => venue.joined).map((venue) => venue.tenantId))
      rememberVenues(directory.items.map((venue) => venue.tenantId))
      return directory
    },
    enabled: enabled && session !== null,
    staleTime: 60_000,
  })
}

/** Вкладка «Заведения». Ключ — внутри `DIRECTORY_QUERY_KEY`: вступил — устарели оба списка. */
export function useVenueList(): UseQueryResult<VenueList, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: [...DIRECTORY_QUERY_KEY, 'list'],
    queryFn: async () => {
      const list = await fetchVenueList(authGet)
      // Свои — первыми: им свободные цвета нужнее, чем тем, куда гость ещё не вступил.
      rememberVenues(
        list.items.filter((venue) => venue.points !== null).map((venue) => venue.tenantId),
      )
      rememberVenues(list.items.map((venue) => venue.tenantId))
      return list
    },
    enabled: session !== null,
    // Акция «до 11:00» кончается сама, а вкладку держат открытой и возвращаются к ней
    // наутро: спрашиваем при возврате и раз в пять минут.
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: 5 * 60_000,
  })
}

/**
 * «Вступить» из списка. После — кошелёк перечитывается; выбрать заведение и
 * вернуться на карту — дело экрана (`pages/venues/Page.tsx`).
 */
export function useJoinFromList(): UseMutationResult<JoinVenueResult, Error, string> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (tenantId) => joinVenue(authPost, tenantId),
    onSuccess: async () => {
      // Список — перечитать при следующем открытии, а не сейчас: гость уходит на карту.
      void queryClient.invalidateQueries({ queryKey: DIRECTORY_QUERY_KEY, refetchType: 'none' })
      // Кошелёк — дочитать до возврата на карту, хоть он сейчас и не на экране:
      // иначе карта мигнула бы прежним заведением, пока новое не приехало.
      await queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY, refetchType: 'all' })
    },
  })
}

/** Витрина «что взять за баллы». Пустая — блок на карте не показывается. */
export function useGuestCatalog(): UseQueryResult<GuestCatalog, Error> {
  const { authGet, session } = useSession()
  const locale = useLocale()
  const select = useCallback(
    (catalog: GuestCatalog): GuestCatalog => ({
      items: catalog.items.map((item) => ({ ...item, name: localName(item.name, locale) })),
    }),
    [locale],
  )

  return useQuery({
    queryKey: CATALOG_QUERY_KEY,
    select,
    queryFn: () => fetchGuestCatalog(authGet),
    enabled: session !== null,
    // Перечитывается, когда меняется баланс (`useWallet`); по таймеру — незачем.
    staleTime: 5 * 60_000,
  })
}

/** Промо-сертификаты, которые можно забрать. Пустой список — блок не показывается. */
export function usePromos(): UseQueryResult<PromoCertificateList, Error> {
  const { authGet, session } = useSession()

  return useQuery({
    queryKey: PROMO_QUERY_KEY,
    queryFn: () => fetchPromos(authGet),
    enabled: session !== null,
  })
}

/**
 * Забрать промо-сертификат. После — витрина и кошелёк перечитываются: промо
 * помечается забранным, а промокод появляется в «Ваших подарках» сразу.
 */
export function useClaimPromo(): UseMutationResult<ClaimedPromoCertificate, Error, string> {
  const { authPost } = useSession()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (offerId) => claimPromo(authPost, offerId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: PROMO_QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: WALLET_QUERY_KEY })
    },
    // Отказ — чаще всего «закончились» или «промо кончилось»: витрина устарела,
    // перечитываем её, чтобы разошедшееся промо не висело с живой кнопкой.
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: PROMO_QUERY_KEY })
    },
  })
}

export { forgetSelectedVenue, rememberSelectedVenue }

/**
 * Какое заведение на экране (вид A+C). Выбор переживает перезагрузку: гость,
 * открывший ThaiNuki, вернётся к ThaiNuki, а не к первому в списке. Выбранного
 * больше нет в кошельке (или не было) — первое. Заведений нет — null.
 */
export function useSelectedVenue(
  memberships: readonly WalletMembership[],
): readonly [WalletMembership | null, (tenantId: string) => void] {
  const [chosen, setChosen] = useState<string | null>(readSelectedVenue)

  // Нажали на уведомление о баллах, а карта уже открыта — на другом заведении.
  useEffect(() => onVenueOpened(setChosen), [])

  const select = useCallback((tenantId: string) => {
    setChosen(tenantId)
    rememberSelectedVenue(tenantId)
  }, [])

  const selected =
    memberships.find((membership) => membership.tenantId === chosen) ?? memberships[0] ?? null

  return [selected, select] as const
}
