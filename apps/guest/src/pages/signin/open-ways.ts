import { AppReleaseResponse } from '@positive/contracts'
import { useQuery } from '@tanstack/react-query'

import { apiRequest } from '../../shared/api/api-client'
import { isNativeApp } from '../../shared/config/platform'
import { telegramChatLink, telegramLink } from '../../shared/invite/invite-link'
import type { PendingInvite } from '../../shared/invite/pending-invite'
import { insideTelegram } from '../../shared/telegram/mini-app'
import { fetchTelegramBot } from '../../shared/telegram/use-telegram-bot'

/** Пакет и схема — как в AndroidManifest.xml приложения гостя. */
const APP_PACKAGE = 'app.positive.loyalty.guest'
const APP_SCHEME = 'positive-loyalty'

/** Приглашение друга или табличка — то, что умеют принять и Telegram, и приложение. */
type VenueLink = Exclude<PendingInvite, { kind: 'partner' }>

/** Адреса двух других способов открыть карту; null — способа сейчас нет. */
export interface OpenWays {
  readonly telegramUrl: string | null
  readonly android: { readonly openUrl: string; readonly apkUrl: string } | null
}

/**
 * Приложение с тем же приглашением. Chrome открывает установленное приложение, а нет его —
 * идёт по запасному адресу и скачивает APK. Приглашение через установку файла не проходит,
 * поэтому страница просит после установки нажать ту же кнопку ещё раз.
 */
export const androidOpenUrl = (apkUrl: string, invite: VenueLink | null): string => {
  const query = new URLSearchParams(
    invite === null
      ? {}
      : {
          venue: invite.tenantId,
          [invite.kind === 'referral' ? 'ref' : 'src']: invite.code,
        },
  )

  return (
    `intent://open?${query.toString()}#Intent;scheme=${APP_SCHEME};package=${APP_PACKAGE};` +
    `S.browser_fallback_url=${encodeURIComponent(apkUrl)};end`
  )
}

/** Дольше не держим гостя без главной кнопки: не узнали имя бота — обычный вход. */
const BOT_MS = 1_500

const botInTime = (): Promise<string | null> =>
  Promise.race([
    fetchTelegramBot(),
    new Promise<null>((resolve) => {
      window.setTimeout(resolve, BOT_MS, null)
    }),
  ])

export interface OpenWaysState extends OpenWays {
  /** Ещё не знаем, какой будет главная кнопка. */
  readonly loading: boolean
}

/**
 * Чем ещё открыть карту — только в браузере: в приложении и в Telegram гость уже выбрал.
 * Приглашение, если оно есть, едет любым путём.
 *
 * ССЫЛКУ НА ПРИЛОЖЕНИЕ НЕ ЖДЁМ: про сборку сервер сам спрашивает GitHub, и медленный ответ
 * отнял бы у гостя главную кнопку. Пришла позже — появится рядом.
 *
 * Блогеру не предлагаем: его токен одноразовый, в ссылку Telegram не входит, а
 * приложение со старыми экранами его потеряло бы. Входит в браузере — карта та же.
 */
export function useOpenWays(pending: PendingInvite | null): OpenWaysState {
  const invite = pending?.kind === 'partner' ? null : pending
  const enabled = pending?.kind !== 'partner' && !isNativeApp() && !insideTelegram()
  const shared = {
    retry: false,
    staleTime: Infinity,
    // Без сети TanStack Query запрос придержал бы — а с ним и кнопки входа.
    networkMode: 'always',
  } as const
  const bot = useQuery({ ...shared, queryKey: ['open-ways', 'bot'], queryFn: botInTime, enabled })
  const apk = useQuery({
    ...shared,
    queryKey: ['open-ways', 'apk'],
    queryFn: () => apiRequest('/app-releases/guest', AppReleaseResponse),
    // Только для Android: в магазинах приложения нет, на iPhone ставить нечего.
    enabled: enabled && /android/i.test(navigator.userAgent),
  })

  return {
    loading: enabled && bot.isPending,
    // С приглашением — в чат бота (`?start=`): иначе чата у друга не появится (владелец 23.12.2026).
    telegramUrl:
      bot.data == null
        ? null
        : invite === null
          ? telegramLink(bot.data)
          : telegramChatLink(bot.data, invite),
    android:
      apk.data === undefined
        ? null
        : { openUrl: androidOpenUrl(apk.data.apkUrl, invite), apkUrl: apk.data.apkUrl },
  }
}
